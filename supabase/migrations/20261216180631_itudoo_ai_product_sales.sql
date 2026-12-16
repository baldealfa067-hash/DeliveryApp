CREATE FUNCTION public.itudoo_ai_product_sales(p_business_id uuid,p_name text,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE needle text;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false)
    OR NOT EXISTS (SELECT 1 FROM itudoo_ai_pilot_private.owners a WHERE a.business_id=p_business_id AND a.owner_id=auth.uid() AND a.enabled) THEN
  RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
 END IF;
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_to<p_from OR (p_to-p_from)>30
    OR p_to>public.restaurant_business_day(now()) OR char_length(p_name)>120 THEN
  RAISE EXCEPTION 'Período ou produto inválido' USING ERRCODE='22023';
 END IF;
 needle := btrim(regexp_replace(lower(translate(p_name,'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç','AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc')),'[^a-z0-9]+',' ','g'));
 IF coalesce(char_length(needle),0)<2 THEN RETURN jsonb_build_object('items','[]'::jsonb); END IF;
 RETURN (
 WITH bounds AS (
  SELECT greatest(public.restaurant_business_day_start(p_from),coalesce((SELECT started_at FROM public.restaurant_operation_start WHERE business_id=p_business_id),'-infinity'::timestamptz)) AS from_at,
         least(public.restaurant_business_day_start(p_to+1),now()) AS to_at
 ), snapshots AS (
  SELECT q->'items' AS items
  FROM public.restaurant_order_receipts r CROSS JOIN bounds b
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.orders)='array' THEN r.orders ELSE '[]'::jsonb END) q
  WHERE r.business_id=p_business_id AND r.recorded_at>=b.from_at AND r.recorded_at<b.to_at
  UNION ALL
  SELECT o.items FROM public.orders o CROSS JOIN bounds b
  CROSS JOIN LATERAL (SELECT coalesce(min(h.created_at),o.updated_at,o.created_at) AS sold_at
    FROM public.order_status_history h WHERE h.order_id=o.id AND h.status IN ('entregue','concluido')) s
  WHERE o.business_id=p_business_id AND o.status IN ('entregue','concluido')
    AND s.sold_at>=b.from_at AND s.sold_at<b.to_at
    AND NOT EXISTS(SELECT 1 FROM public.restaurant_receipt_orders m WHERE m.order_id=o.id)
 ), source AS (
  SELECT btrim(i->>'name') AS name,
    CASE WHEN coalesce(i->>'qty',i->>'quantity') ~ '^[0-9]{1,7}$' THEN coalesce(i->>'qty',i->>'quantity')::bigint ELSE NULL END AS qty
  FROM snapshots s CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.items)='array' THEN s.items ELSE '[]'::jsonb END) i
  WHERE coalesce(lower(i->>'complimentary'),'false') <> 'true' AND (i->>'price' IS NULL OR i->>'price' !~ '^0(\.0+)?$')
  UNION ALL
  SELECT btrim(m.name),0 FROM public.menu_items m WHERE m.business_id=p_business_id
 ), norms AS (
  SELECT name,qty,btrim(regexp_replace(lower(translate(name,'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç','AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc')),'[^a-z0-9]+',' ','g')) AS n
  FROM source WHERE name IS NOT NULL AND name<>''
 ), grouped AS (
  SELECT min(name) AS name, CASE WHEN count(*) FILTER (WHERE qty IS NULL)=0 THEN sum(qty) ELSE NULL END AS quantity,n
  FROM norms WHERE (strpos(' '||n||' ',' '||needle||' ')>0 OR (needle IN ('agua','eau','water') AND n ~ '(^| )(agua|eau|water)( |$)')) GROUP BY n
 ), chosen AS (
  SELECT name,quantity,n FROM grouped ORDER BY (n=needle) DESC, n LIMIT 21
 )
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('name',name,'quantity',quantity) ORDER BY (n=needle) DESC,n),'[]'::jsonb)) FROM chosen
 );
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_product_sales(uuid,text,date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_product_sales(uuid,text,date,date) TO authenticated;
