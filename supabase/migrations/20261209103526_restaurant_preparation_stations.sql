ALTER TABLE public.restaurant_team DROP CONSTRAINT restaurant_team_permissions_check;
ALTER TABLE public.restaurant_team ADD CONSTRAINT restaurant_team_permissions_check
  CHECK (permissions <@ ARRAY['orders','finance','commission','kitchen','bar']);

DO $$
DECLARE definition text;
DECLARE original text := 'ARRAY[''orders'',''finance'',''commission'']';
BEGIN
  definition := pg_get_functiondef('public.set_restaurant_team_access(uuid,text,text[])'::regprocedure);
  IF strpos(definition,original)=0 THEN RAISE EXCEPTION 'Restaurant permission validation not found'; END IF;
  EXECUTE replace(definition,original,'ARRAY[''orders'',''finance'',''commission'',''kitchen'',''bar'']');
END;
$$;

ALTER TABLE public.menu_items
  ADD COLUMN preparation_station text NOT NULL DEFAULT 'kitchen' CHECK (preparation_station IN ('kitchen','bar'));

CREATE TABLE public.restaurant_preparation_stations (
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  station text NOT NULL CHECK (station IN ('kitchen','bar')),
  enabled boolean NOT NULL,
  enabled_at timestamptz NOT NULL DEFAULT now(),
  first_enabled_at timestamptz,
  PRIMARY KEY (business_id, station)
);
ALTER TABLE public.restaurant_preparation_stations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_preparation_stations FROM PUBLIC, anon, authenticated;

CREATE TABLE public.restaurant_preparation_marks (
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  station text NOT NULL CHECK (station IN ('kitchen','bar')),
  line_key text NOT NULL,
  ready_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, station, line_key)
);
ALTER TABLE public.restaurant_preparation_marks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_preparation_marks FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.get_restaurant_preparation_settings(p_business_id uuid)
RETURNS TABLE(kitchen boolean, bar boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (
    public.has_restaurant_permission(p_business_id,'orders') OR public.has_restaurant_permission(p_business_id,'kitchen')
    OR public.has_restaurant_permission(p_business_id,'bar')
  ) THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT coalesce(bool_or(s.enabled) FILTER (WHERE s.station='kitchen'),false),
    coalesce(bool_or(s.enabled) FILTER (WHERE s.station='bar'),false)
  FROM public.restaurant_preparation_stations s WHERE s.business_id=p_business_id;
END;
$$;

CREATE FUNCTION public.set_restaurant_preparation_station(p_business_id uuid, p_station text, p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.restaurant_preparation_stations (business_id,station,enabled,first_enabled_at)
  VALUES (p_business_id,p_station,p_enabled,CASE WHEN p_enabled THEN now() END)
  ON CONFLICT (business_id,station) DO UPDATE SET enabled=excluded.enabled,
    enabled_at=CASE WHEN excluded.enabled AND NOT restaurant_preparation_stations.enabled
      THEN now() ELSE restaurant_preparation_stations.enabled_at END,
    first_enabled_at=coalesce(restaurant_preparation_stations.first_enabled_at,excluded.first_enabled_at);
END;
$$;

-- Order items carry their original price. This separate snapshot keeps their
-- destination stable without changing the order payload or its checkout.
CREATE TABLE public.restaurant_preparation_order_routes (
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  menu_item_id uuid NOT NULL,
  station text NOT NULL CHECK (station IN ('kitchen','bar')),
  PRIMARY KEY (order_id,menu_item_id)
);
ALTER TABLE public.restaurant_preparation_order_routes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_preparation_order_routes FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.capture_restaurant_preparation_routes(p_order_id uuid,p_business_id uuid,p_items jsonb)
RETURNS void LANGUAGE sql SET search_path = ''
AS $$
  INSERT INTO public.restaurant_preparation_order_routes(order_id,menu_item_id,station)
  SELECT DISTINCT p_order_id,m.id,m.preparation_station
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_items)='array' THEN p_items ELSE '[]'::jsonb END) i(line)
  JOIN public.menu_items m ON m.business_id=p_business_id AND m.id=CASE
    WHEN i.line->>'menu_item_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    THEN (i.line->>'menu_item_id')::uuid END
  WHERE EXISTS (SELECT 1 FROM public.restaurant_preparation_stations s
    WHERE s.business_id=p_business_id AND s.first_enabled_at IS NOT NULL)
  ON CONFLICT (order_id,menu_item_id) DO NOTHING;
$$;

CREATE FUNCTION public.capture_restaurant_preparation_order()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.business_id IS NOT NULL THEN
    PERFORM public.capture_restaurant_preparation_routes(NEW.id,NEW.business_id,NEW.items);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER capture_restaurant_preparation_order
  AFTER INSERT OR UPDATE OF items,status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.capture_restaurant_preparation_order();

-- Identical lines are numbered within their own set. Editing an unrelated
-- line leaves existing marks, and a changed quantity needs a new mark.
CREATE FUNCTION public.restaurant_routed_order_items(p_business_id uuid,p_order_id uuid,p_items jsonb)
RETURNS TABLE(station text,line_key text,item_name text,quantity numeric,unit_price numeric)
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT coalesce(route.station,m.preparation_station,'kitchen'),
    encode(sha256(convert_to(jsonb_build_array(
      i.line,row_number() OVER (PARTITION BY i.line ORDER BY i.position)
    )::text,'UTF8')),'hex'),
    coalesce(nullif(i.line->>'name',''),m.name),
    CASE WHEN i.line->>'qty' ~ '^[0-9]{1,9}([.][0-9]{1,4})?$' THEN (i.line->>'qty')::numeric END,
    CASE WHEN i.line->>'price' ~ '^[0-9]{1,12}([.][0-9]{1,4})?$' THEN (i.line->>'price')::numeric END
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_items)='array' THEN p_items ELSE '[]'::jsonb END)
    WITH ORDINALITY i(line,position)
  CROSS JOIN LATERAL (
    SELECT CASE WHEN i.line->>'menu_item_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      THEN (i.line->>'menu_item_id')::uuid END AS id
  ) product
  LEFT JOIN public.restaurant_preparation_order_routes route ON route.order_id=p_order_id AND route.menu_item_id=product.id
  LEFT JOIN public.menu_items m ON m.business_id=p_business_id AND m.id=product.id;
$$;

CREATE FUNCTION public.restaurant_preparation_items(p_business_id uuid, p_order_id uuid, p_station text)
RETURNS TABLE(order_id uuid, order_number text, table_number integer, created_at timestamptz, station text,
  line_key text, item_name text, quantity numeric, ready boolean, unit_price numeric)
LANGUAGE sql STABLE SET search_path = ''
AS $$
  WITH lines AS (
    SELECT o.id AS order_id, o.order_number::text AS order_number, o.table_number, o.created_at, o.status, i.*
    FROM public.orders o
    LEFT JOIN public.restaurant_operation_start operation ON operation.business_id=o.business_id
    CROSS JOIN LATERAL public.restaurant_routed_order_items(o.business_id,o.id,o.items) i
    JOIN public.restaurant_preparation_stations s ON s.business_id=o.business_id AND s.station=i.station AND s.enabled
    WHERE o.business_id=p_business_id AND (p_order_id IS NULL OR o.id=p_order_id)
      AND (p_station IS NULL OR p_station=s.station)
      AND (
        (o.status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto')
          AND (o.status<>'novo' OR o.source='manual' OR o.table_number IS NOT NULL))
        -- Customers can pay up front. A paid counter order remains in
        -- preparation until its items have been marked ready.
        OR (o.status='concluido' AND o.consumption_option IN ('comer_no_local','para_levar')
          AND (o.created_at>=greatest(s.enabled_at,operation.started_at)
            OR EXISTS (SELECT 1 FROM public.order_status_history h
              WHERE h.order_id=o.id AND h.status='concluido' AND h.created_at>=greatest(s.enabled_at,operation.started_at))))
      )
  ), progress AS (
    SELECT l.*, mark.order_id IS NOT NULL AS ready,
      bool_and(mark.order_id IS NOT NULL) OVER (PARTITION BY l.order_id,l.station) AS fully_ready
    FROM lines l
    LEFT JOIN public.restaurant_preparation_marks mark
      ON mark.order_id=l.order_id AND mark.station=l.station AND mark.line_key=l.line_key
    WHERE l.quantity>0 AND l.item_name IS NOT NULL
  )
  SELECT p.order_id,p.order_number,p.table_number,p.created_at,p.station,p.line_key,p.item_name,p.quantity,p.ready,p.unit_price
  FROM progress p
  WHERE p.status<>'concluido' OR NOT p.fully_ready OR p.created_at>=now()-interval '1 day' OR p_order_id IS NOT NULL
  ORDER BY p.created_at,p.order_id,p.line_key;
$$;

CREATE FUNCTION public.get_restaurant_preparation_items(p_business_id uuid, p_station text DEFAULT NULL, p_order_id uuid DEFAULT NULL)
RETURNS TABLE(order_id uuid, order_number text, table_number integer, created_at timestamptz, station text,
  line_key text, item_name text, quantity numeric, ready boolean, unit_price numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(
    (p_station IN ('kitchen','bar') AND public.has_restaurant_permission(p_business_id,p_station))
    OR (p_station IS NULL AND p_order_id IS NOT NULL AND public.has_restaurant_permission(p_business_id,'orders')),
    false
  ) THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT * FROM public.restaurant_preparation_items(p_business_id,p_order_id,p_station);
END;
$$;

CREATE FUNCTION public.set_restaurant_preparation_item_ready(
  p_business_id uuid, p_order_id uuid, p_station text, p_line_key text, p_ready boolean
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_station IS NULL OR p_station NOT IN ('kitchen','bar')
    OR NOT public.has_restaurant_permission(p_business_id,p_station) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.restaurant_preparation_stations
    WHERE business_id=p_business_id AND station=p_station AND enabled FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Este ecrã está desativado.' USING ERRCODE='PT409'; END IF;
  PERFORM 1 FROM public.orders WHERE id=p_order_id AND business_id=p_business_id FOR UPDATE;
  IF NOT FOUND OR p_ready IS NULL THEN
    RAISE EXCEPTION 'O artigo já foi alterado ou o pedido foi fechado.' USING ERRCODE='PT409';
  END IF;
  PERFORM public.capture_restaurant_preparation_routes(p_order_id,p_business_id,o.items)
    FROM public.orders o WHERE o.id=p_order_id;
  IF NOT EXISTS (
    SELECT 1 FROM public.restaurant_preparation_items(p_business_id,p_order_id,p_station) i WHERE i.line_key=p_line_key
  ) THEN RAISE EXCEPTION 'O artigo já foi alterado ou o pedido foi fechado.' USING ERRCODE='PT409'; END IF;
  IF p_ready THEN
    INSERT INTO public.restaurant_preparation_marks (order_id,station,line_key)
    VALUES (p_order_id,p_station,p_line_key) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.restaurant_preparation_marks WHERE order_id=p_order_id AND station=p_station AND line_key=p_line_key;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.get_restaurant_preparation_settings(uuid),
  public.set_restaurant_preparation_station(uuid,text,boolean),
  public.capture_restaurant_preparation_routes(uuid,uuid,jsonb),
  public.capture_restaurant_preparation_order(),
  public.restaurant_routed_order_items(uuid,uuid,jsonb),
  public.restaurant_preparation_items(uuid,uuid,text),
  public.get_restaurant_preparation_items(uuid,text,uuid),
  public.set_restaurant_preparation_item_ready(uuid,uuid,text,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_restaurant_preparation_settings(uuid),
  public.set_restaurant_preparation_station(uuid,text,boolean),
  public.get_restaurant_preparation_items(uuid,text,uuid),
  public.set_restaurant_preparation_item_ready(uuid,uuid,text,text,boolean) TO authenticated;

CREATE FUNCTION public.get_restaurant_preparation_history(
  p_business_id uuid, p_station text, p_day date, p_offset integer DEFAULT 0
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_station IS NULL OR p_station NOT IN ('kitchen','bar')
    OR NOT public.has_restaurant_permission(p_business_id,p_station) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
  END IF;
  IF p_day IS NULL OR NOT isfinite(p_day) OR p_day>public.restaurant_business_day(now())
    OR p_offset IS NULL OR p_offset<0 THEN
    RAISE EXCEPTION 'Data inválida.' USING ERRCODE='22023';
  END IF;
  RETURN (
    WITH bounds AS (
      SELECT greatest(
        public.restaurant_business_day_start(p_day),station.first_enabled_at,operation.started_at
      ) AS starts_at, public.restaurant_business_day_start(p_day+1) AS ends_at
      FROM public.restaurant_preparation_stations station
      LEFT JOIN public.restaurant_operation_start operation ON operation.business_id=station.business_id
      WHERE station.business_id=p_business_id AND station.station=p_station
        AND station.enabled AND station.first_enabled_at IS NOT NULL
    ), closed_orders AS (
      SELECT o.id, o.order_number::text AS order_number, o.table_number, o.status, o.items, completion.finished_at
      FROM public.orders o
      CROSS JOIN bounds
      LEFT JOIN public.restaurant_receipt_orders link ON link.order_id=o.id
      LEFT JOIN public.restaurant_order_receipts receipt ON receipt.order_id=link.receipt_id AND receipt.business_id=o.business_id
      LEFT JOIN LATERAL (
        SELECT min(h.created_at) AS completed_at
        FROM public.order_status_history h
        WHERE h.order_id=o.id AND ((o.status='cancelado' AND h.status='cancelado')
          OR (o.status<>'cancelado' AND h.status IN ('concluido','entregue')))
      ) history ON o.status='cancelado' OR receipt.recorded_at IS NULL
      CROSS JOIN LATERAL (
        SELECT coalesce(CASE WHEN o.status<>'cancelado' THEN receipt.recorded_at END,
          history.completed_at,o.updated_at,o.created_at) AS finished_at
      ) completion
      WHERE o.business_id=p_business_id AND o.status IN ('concluido','entregue','cancelado')
        AND completion.finished_at>=bounds.starts_at AND completion.finished_at<bounds.ends_at
    ), tickets AS (
      SELECT o.id AS order_id,o.order_number,o.table_number,o.status,o.finished_at,
        jsonb_agg(jsonb_build_object(
          'line_key',line.line_key,'item_name',line.item_name,'quantity',line.quantity,'unit_price',line.unit_price
        ) ORDER BY line.line_key) AS items,
        coalesce(sum(line.unit_price*line.quantity),0) AS order_value,
        coalesce(sum(line.quantity) FILTER (WHERE line.unit_price>0),0) AS billed_units,
        count(*) FILTER (WHERE line.unit_price IS NULL) AS missing_prices
      FROM closed_orders o
      CROSS JOIN LATERAL public.restaurant_routed_order_items(p_business_id,o.id,o.items) line
      WHERE line.station=p_station AND line.item_name IS NOT NULL AND line.quantity>0
      GROUP BY o.id,o.order_number,o.table_number,o.status,o.finished_at
    ), page AS (
      SELECT order_id,order_number,table_number,status,finished_at,items,order_value
      FROM tickets ORDER BY finished_at DESC,order_id LIMIT 30 OFFSET p_offset
    )
    SELECT jsonb_build_object(
      'orders',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY page.finished_at DESC,page.order_id) FROM page),'[]'::jsonb),
      'ticket_count',count(*),
      'sold_orders',count(*) FILTER (WHERE status<>'cancelado' AND order_value>0),
      'sold_units',coalesce(sum(billed_units) FILTER (WHERE status<>'cancelado'),0),
      'total_sold',coalesce(sum(order_value) FILTER (WHERE status<>'cancelado'),0),
      'missing_prices',coalesce(sum(missing_prices) FILTER (WHERE status<>'cancelado'),0)
    )
    FROM tickets
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_restaurant_preparation_history(uuid,text,date,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_restaurant_preparation_history(uuid,text,date,integer) TO authenticated;
