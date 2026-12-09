-- Keep the destination used at sale time even when preparation screens are off.
CREATE OR REPLACE FUNCTION public.capture_restaurant_preparation_routes(p_order_id uuid,p_business_id uuid,p_items jsonb)
RETURNS void LANGUAGE sql SET search_path = ''
AS $$
  INSERT INTO public.restaurant_preparation_order_routes(order_id,menu_item_id,station)
  SELECT DISTINCT p_order_id,m.id,m.preparation_station
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_items)='array' THEN p_items ELSE '[]'::jsonb END) i(line)
  JOIN public.menu_items m ON m.business_id=p_business_id AND m.id=CASE
    WHEN i.line->>'menu_item_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    THEN (i.line->>'menu_item_id')::uuid END
  ON CONFLICT (order_id,menu_item_id) DO NOTHING;
$$;

-- Use one definition of paid product lines for the product and area reports.
CREATE FUNCTION public.restaurant_sold_product_lines(p_business_id uuid,p_from date,p_to date)
RETURNS TABLE(order_id uuid, menu_id text, item_name text, qty numeric, price numeric)
LANGUAGE sql STABLE SET search_path = ''
AS $$
  WITH bounds AS (
    SELECT greatest(coalesce(public.restaurant_business_day_start(p_from),'-infinity'::timestamptz),
      coalesce((SELECT started_at FROM public.restaurant_operation_start WHERE business_id=p_business_id),'-infinity'::timestamptz)
    ) AS start_at, public.restaurant_business_day_start(p_to+1) AS end_at
  ), sold AS (
    SELECT o.id, o.items
    FROM public.restaurant_order_receipts r
    JOIN public.restaurant_receipt_orders receipt ON receipt.receipt_id=r.order_id
    JOIN public.orders o ON o.id=receipt.order_id AND o.business_id=r.business_id
    CROSS JOIN bounds b
    WHERE r.business_id=p_business_id AND r.recorded_at>=b.start_at AND r.recorded_at<b.end_at
      AND o.status<>'cancelado' AND NOT EXISTS (SELECT 1 FROM public.restaurant_order_voids v WHERE v.order_id=o.id)
    UNION ALL
    SELECT o.id, o.items
    FROM public.orders o
    CROSS JOIN bounds b
    CROSS JOIN LATERAL (
      SELECT coalesce(min(h.created_at),o.updated_at,o.created_at) AS sold_at
      FROM public.order_status_history h WHERE h.order_id=o.id AND h.status IN ('concluido','entregue')
    ) completion
    WHERE o.business_id=p_business_id AND o.status IN ('concluido','entregue')
      AND completion.sold_at>=b.start_at AND completion.sold_at<b.end_at
      AND NOT EXISTS (SELECT 1 FROM public.restaurant_receipt_orders receipt WHERE receipt.order_id=o.id)
      AND NOT EXISTS (SELECT 1 FROM public.restaurant_order_voids v WHERE v.order_id=o.id)
  )
  SELECT s.id, nullif(i.line->>'menu_item_id',''), nullif(btrim(i.line->>'name'),''),
    CASE WHEN i.line->>'qty' ~ '^[0-9]{1,9}([.][0-9]{1,4})?$' THEN (i.line->>'qty')::numeric END,
    CASE WHEN i.line->>'price' ~ '^[0-9]{1,12}([.][0-9]{1,4})?$' THEN (i.line->>'price')::numeric END
  FROM sold s
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.items)='array'
    THEN s.items ELSE '[]'::jsonb END) AS i(line)
  WHERE coalesce(i.line->>'complimentary','false')<>'true';
$$;
REVOKE ALL ON FUNCTION public.restaurant_sold_product_lines(uuid,date,date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_restaurant_product_sales(p_business_id uuid,p_from date,p_to date)
RETURNS TABLE(product_key text,name text,sold_units numeric,revenue numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
  END IF;
  IF p_to IS NULL OR p_to>public.restaurant_business_day(now()) OR p_from>p_to THEN
    RAISE EXCEPTION 'Data inválida.' USING ERRCODE='22023';
  END IF;
  RETURN QUERY
    SELECT coalesce(r.menu_id,'name:' || lower(r.item_name)), coalesce(max(menu.name),max(r.item_name)), sum(r.qty), sum(r.qty*r.price)
    FROM public.restaurant_sold_product_lines(p_business_id,p_from,p_to) r
    LEFT JOIN public.menu_items menu ON menu.business_id=p_business_id AND menu.id::text=r.menu_id
    WHERE r.qty>0 AND r.price>0 AND (r.item_name IS NOT NULL OR menu.id IS NOT NULL)
    GROUP BY 1
    ORDER BY 3 DESC, 4 DESC, 1
    LIMIT 20;
END;
$$;

CREATE FUNCTION public.get_restaurant_station_finance(p_business_id uuid,p_from date,p_to date)
RETURNS TABLE(station text, sold_orders bigint, sold_units numeric, revenue numeric,
  purchase_count bigint, purchases numeric, expense_count bigint, expenses numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
  END IF;
  IF p_to IS NULL OR NOT isfinite(p_to) OR p_to>public.restaurant_business_day(now())
    OR (p_from IS NOT NULL AND (NOT isfinite(p_from) OR p_from>p_to)) THEN
    RAISE EXCEPTION 'Data inválida.' USING ERRCODE='22023';
  END IF;

  RETURN QUERY
    WITH areas(area) AS (VALUES ('kitchen'),('bar'),('unassigned')),
    sales AS (
      SELECT coalesce(route.station,'unassigned') AS area, count(DISTINCT line.order_id) AS order_count,
        sum(line.qty) AS units, sum(line.qty*line.price) AS amount
      FROM public.restaurant_sold_product_lines(p_business_id,p_from,p_to) line
      LEFT JOIN public.restaurant_preparation_order_routes route ON route.order_id=line.order_id
        AND route.menu_item_id=CASE WHEN line.menu_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
          THEN line.menu_id::uuid END
      WHERE line.qty>0 AND line.price>0
      GROUP BY 1
    ), purchase_lines AS (
      SELECT p.id, CASE WHEN item.value->>'category' IN ('kitchen','bar') THEN item.value->>'category'
        ELSE 'unassigned' END AS area, (item.value->>'subtotal')::numeric AS subtotal
      FROM public.restaurant_purchases p
      CROSS JOIN LATERAL jsonb_array_elements(p.lines) item(value)
      WHERE p.business_id=p_business_id AND (p_from IS NULL OR p.purchased_on>=p_from) AND p.purchased_on<=p_to
    ), purchases_by_area AS (
      SELECT l.area,count(DISTINCT l.id) AS entry_count,sum(l.subtotal) AS amount FROM purchase_lines l
      WHERE l.subtotal>0 GROUP BY l.area
    ), expenses_by_area AS (
      SELECT CASE WHEN e.category IN ('kitchen','bar') THEN e.category ELSE 'unassigned' END AS area,
        count(*) AS entry_count,sum(e.amount) AS amount
      FROM public.restaurant_expenses e
      WHERE e.business_id=p_business_id AND e.kind='operational' AND (p_from IS NULL OR e.spent_on>=p_from) AND e.spent_on<=p_to
      GROUP BY 1
    )
    SELECT a.area,coalesce(s.order_count,0),coalesce(s.units,0),coalesce(s.amount,0),
      coalesce(p.entry_count,0),coalesce(p.amount,0),coalesce(e.entry_count,0),coalesce(e.amount,0)
    FROM areas a LEFT JOIN sales s USING (area) LEFT JOIN purchases_by_area p USING (area)
      LEFT JOIN expenses_by_area e USING (area)
    ORDER BY CASE a.area WHEN 'bar' THEN 1 WHEN 'kitchen' THEN 2 ELSE 3 END;
END;
$$;

REVOKE ALL ON FUNCTION public.get_restaurant_station_finance(uuid,date,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_restaurant_station_finance(uuid,date,date) TO authenticated;
