ALTER TABLE public.restaurant_products
  ADD CONSTRAINT restaurant_products_business_product_key UNIQUE (business_id, id);

CREATE TABLE public.restaurant_recipe_ingredients (
  business_id uuid NOT NULL,
  menu_item_id uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
  unit text NOT NULL,
  PRIMARY KEY (business_id, menu_item_id, product_id),
  FOREIGN KEY (business_id, menu_item_id) REFERENCES public.menu_items (business_id, id) ON DELETE CASCADE,
  FOREIGN KEY (business_id, product_id) REFERENCES public.restaurant_products (business_id, id)
);

CREATE INDEX restaurant_recipe_ingredients_product_idx
  ON public.restaurant_recipe_ingredients (business_id, product_id);
CREATE INDEX restaurant_purchases_lines_idx
  ON public.restaurant_purchases USING gin (lines jsonb_path_ops);
ALTER TABLE public.restaurant_recipe_ingredients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_recipe_ingredients FROM PUBLIC, anon, authenticated;

-- A purchase can have several prices for the same ingredient. Use the effective
-- cost across those lines in the latest dated purchase using the current unit.
CREATE FUNCTION public.restaurant_recipe_cost_rows(p_business_id uuid, p_menu_item_id uuid)
RETURNS TABLE(product_id uuid, quantity numeric, unit text, unit_cost numeric)
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT r.product_id, r.quantity, r.unit, latest.unit_cost
  FROM public.restaurant_recipe_ingredients r
  JOIN public.restaurant_products product
    ON product.business_id=r.business_id AND product.id=r.product_id
  LEFT JOIN LATERAL (
    SELECT sum(l.subtotal)/nullif(sum(l.quantity),0) AS unit_cost
    FROM public.restaurant_purchases p
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.lines)='array' THEN p.lines ELSE '[]'::jsonb END) item(value)
    CROSS JOIN LATERAL (
      SELECT CASE WHEN jsonb_typeof(item.value->'quantity')='number' THEN (item.value->>'quantity')::numeric END AS quantity,
        CASE WHEN jsonb_typeof(item.value->'subtotal')='number' THEN (item.value->>'subtotal')::numeric END AS subtotal
    ) l
    WHERE p.business_id=r.business_id
      AND p.lines @> jsonb_build_array(jsonb_build_object('product_id',r.product_id,'unit',r.unit))
      AND r.unit=product.unit AND product.kind='ingredient'
      AND item.value->>'product_id'=r.product_id::text AND item.value->>'unit'=r.unit AND l.quantity>0 AND l.subtotal>=0
    GROUP BY p.id, p.purchased_on, p.recorded_at
    ORDER BY p.purchased_on DESC, p.recorded_at DESC, p.id DESC
    LIMIT 1
  ) latest ON true
  WHERE r.business_id=p_business_id AND r.menu_item_id=p_menu_item_id;
$$;

CREATE FUNCTION public.get_restaurant_recipe(p_business_id uuid, p_menu_item_id uuid)
RETURNS TABLE(product_id uuid, quantity numeric, unit text, unit_cost numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT * FROM public.restaurant_recipe_cost_rows(p_business_id,p_menu_item_id);
END;
$$;

CREATE FUNCTION public.save_restaurant_recipe(p_business_id uuid, p_menu_item_id uuid, p_lines jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  expected_count integer;
  inserted_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Receita inválida.' USING ERRCODE='22023';
  END IF;
  expected_count := jsonb_array_length(p_lines);
  IF expected_count>100 THEN
    RAISE EXCEPTION 'Uma receita pode ter até 100 ingredientes.' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.menu_items
    WHERE business_id=p_business_id AND id=p_menu_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produto do menu indisponível.' USING ERRCODE='22023';
  END IF;
  -- Lock the ingredient rows so changing their unit and saving a recipe cannot race.
  PERFORM 1 FROM public.restaurant_products p
    JOIN jsonb_to_recordset(p_lines) AS l(product_id uuid) ON l.product_id=p.id
    WHERE p.business_id=p_business_id ORDER BY p.id FOR SHARE OF p;

  DELETE FROM public.restaurant_recipe_ingredients WHERE business_id=p_business_id AND menu_item_id=p_menu_item_id;
  INSERT INTO public.restaurant_recipe_ingredients(business_id,menu_item_id,product_id,quantity,unit)
    SELECT p_business_id,p_menu_item_id,p.id,l.quantity,p.unit
    FROM jsonb_to_recordset(p_lines) AS l(product_id uuid, quantity numeric, unit text)
    JOIN public.restaurant_products p ON p.id=l.product_id AND p.business_id=p_business_id
    WHERE p.kind='ingredient' AND p.unit=l.unit
      AND l.quantity BETWEEN 0.001 AND 999999999.999 AND l.quantity=round(l.quantity,3);
  GET DIAGNOSTICS inserted_count=ROW_COUNT;
  IF inserted_count<>expected_count THEN
    RAISE EXCEPTION 'Confirma os ingredientes, as unidades e as quantidades.' USING ERRCODE='22023';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.capture_restaurant_order_cost()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.business_id IS NULL OR NEW.status NOT IN ('concluido','entregue') OR EXISTS (
    SELECT 1 FROM public.restaurant_order_costs WHERE order_id=NEW.id
  ) THEN RETURN NEW; END IF;
  INSERT INTO public.restaurant_order_costs(order_id,business_id,lines,total_cost)
  SELECT NEW.id,NEW.business_id,
    coalesce(jsonb_agg(jsonb_build_object('name',item.value->>'name','menu_item_id',item.value->>'menu_item_id',
      'qty',line.qty,'revenue',line.price*line.qty,'cost',item_cost.unit_cost*line.qty)), '[]'::jsonb),
    CASE WHEN count(*)>0 AND bool_and(item_cost.unit_cost IS NOT NULL AND line.qty IS NOT NULL AND line.price IS NOT NULL)
      THEN sum(item_cost.unit_cost*line.qty) END
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(NEW.items)='array' THEN NEW.items ELSE '[]'::jsonb END) AS item(value)
  CROSS JOIN LATERAL (
    SELECT CASE WHEN item.value->>'qty' ~ '^[0-9]{1,9}([.][0-9]{1,4})?$' THEN (item.value->>'qty')::numeric END AS qty,
      CASE WHEN item.value->>'price' ~ '^[0-9]{1,12}([.][0-9]{1,4})?$' THEN (item.value->>'price')::numeric END AS price
  ) line
  LEFT JOIN public.menu_items menu ON menu.business_id=NEW.business_id AND menu.id=CASE WHEN item.value->>'menu_item_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    THEN (item.value->>'menu_item_id')::uuid END
  LEFT JOIN public.restaurant_products product ON product.business_id=NEW.business_id AND product.menu_item_id=menu.id
  CROSS JOIN LATERAL (
    SELECT CASE WHEN count(*)=0 THEN product.average_unit_cost
      WHEN bool_and(r.unit_cost IS NOT NULL) THEN sum(r.quantity*r.unit_cost) END AS unit_cost
    FROM public.restaurant_recipe_cost_rows(NEW.business_id,menu.id) r
  ) item_cost
  ON CONFLICT (order_id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.get_restaurant_product_sales(p_business_id uuid, p_from date, p_to date)
RETURNS TABLE(product_key text, name text, sold_units numeric, revenue numeric)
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
    WITH bounds AS (
      SELECT greatest(
        coalesce(public.restaurant_business_day_start(p_from),'-infinity'::timestamptz),
        coalesce((SELECT started_at FROM public.restaurant_operation_start WHERE business_id=p_business_id),'-infinity'::timestamptz)
      ) AS start_at, public.restaurant_business_day_start(p_to+1) AS end_at
    ), sold AS (
      SELECT o.items
      FROM public.restaurant_order_receipts r
      JOIN public.restaurant_receipt_orders receipt ON receipt.receipt_id=r.order_id
      JOIN public.orders o ON o.id=receipt.order_id AND o.business_id=r.business_id
      CROSS JOIN bounds b
      WHERE r.business_id=p_business_id AND r.recorded_at>=b.start_at AND r.recorded_at<b.end_at
        AND o.status<>'cancelado' AND NOT EXISTS (SELECT 1 FROM public.restaurant_order_voids v WHERE v.order_id=o.id)
      UNION ALL
      SELECT o.items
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
    ), rows AS (
      SELECT nullif(i.line->>'menu_item_id','') AS menu_id, nullif(btrim(i.line->>'name'),'') AS item_name,
        CASE WHEN i.line->>'qty' ~ '^[0-9]{1,9}([.][0-9]{1,4})?$' THEN (i.line->>'qty')::numeric END AS qty,
        CASE WHEN i.line->>'price' ~ '^[0-9]{1,12}([.][0-9]{1,4})?$' THEN (i.line->>'price')::numeric END AS price
      FROM sold
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(sold.items)='array'
        THEN sold.items ELSE '[]'::jsonb END) AS i(line)
      WHERE coalesce(i.line->>'complimentary','false')<>'true'
    )
    SELECT coalesce(r.menu_id,'name:' || lower(r.item_name)), coalesce(max(menu.name),max(r.item_name)), sum(r.qty), sum(r.qty*r.price)
    FROM rows r
    LEFT JOIN public.menu_items menu ON menu.business_id=p_business_id AND menu.id::text=r.menu_id
    WHERE r.qty>0 AND r.price>0 AND (r.item_name IS NOT NULL OR menu.id IS NOT NULL)
    GROUP BY 1
    ORDER BY 3 DESC, 4 DESC, 1
    LIMIT 20;
END;
$$;

REVOKE ALL ON FUNCTION public.restaurant_recipe_cost_rows(uuid,uuid), public.get_restaurant_recipe(uuid,uuid),
  public.save_restaurant_recipe(uuid,uuid,jsonb), public.get_restaurant_product_sales(uuid,date,date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_restaurant_recipe(uuid,uuid), public.save_restaurant_recipe(uuid,uuid,jsonb),
  public.get_restaurant_product_sales(uuid,date,date) TO authenticated;
