-- The assistant shows a calculated shortlist without writing a shared draft.
-- On confirmation the panel sends the exact rows that were shown, not another
-- automatic estimate that could change between reviewing and saving.
CREATE FUNCTION public.itudoo_ai_suggest_market_draft(p_business_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid:=itudoo_ai_pilot_private.require_stock_batch_owner(p_business_id);
 day date:=public.restaurant_business_day(now());
 items jsonb; criterion jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM itudoo_ai_pilot_private.owners o
  WHERE o.business_id=p_business_id AND o.owner_id=actor AND o.enabled AND o.phase1_enabled) THEN
  RAISE EXCEPTION 'Fase 1 desativada' USING ERRCODE='42501';
 END IF;
 criterion:=jsonb_build_object('kind','recent_sales_cover','lookback_days',7,'target_days',3,'scope','tracked_resale_by_product_id',
  'top_sales_limit',20,'sales_from',day-7,'sales_to',day-1,'default_category','kitchen');
 WITH demand AS (
  SELECT p.id,p.name,p.unit,greatest(0,ceil(s.sold_units*3/7)-coalesce(CASE WHEN m.track_stock THEN m.stock_qty::numeric ELSE p.inventory_qty END,0)) AS needed
  FROM public.get_restaurant_product_sales(p_business_id,day-7,day-1) s
  JOIN public.menu_items m ON m.business_id=p_business_id AND m.id::text=s.product_key
  JOIN public.restaurant_products p ON p.business_id=m.business_id AND p.menu_item_id=m.id
  WHERE p.kind='resale' AND NOT p.purchase_by_weight AND (m.track_stock OR p.track_inventory)
    AND lower(btrim(p.unit)) IN ('un','unidade','unidades') AND s.sold_units>0
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('name',d.name,'quantity',d.needed,'unit',d.unit,'category','kitchen','line_total',null) ORDER BY d.name,d.id),'[]') INTO items
 FROM demand d WHERE d.needed BETWEEN 0.001 AND 999999;
 RETURN jsonb_build_object('status',CASE WHEN jsonb_array_length(items)>0 THEN 'preview' ELSE 'empty' END,
  'lines',items,'criterion',criterion);
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_suggest_market_draft(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_suggest_market_draft(uuid) TO authenticated;
