CREATE TABLE itudoo_ai_pilot_private.market_draft_requests (
 business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,list_id uuid NOT NULL UNIQUE,criterion jsonb NOT NULL,
 PRIMARY KEY (business_id,request_id)
);
ALTER TABLE itudoo_ai_pilot_private.market_draft_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON itudoo_ai_pilot_private.market_draft_requests FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.itudoo_ai_create_market_draft(p_business_id uuid,p_request_id uuid,p_date date,p_auto boolean,p_items jsonb,p_supplier_name text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid:=itudoo_ai_pilot_private.require_phase1_owner(p_business_id); day date:=public.restaurant_business_day(now());
 list_id uuid; ref public.restaurant_market_lists%ROWTYPE; supplier_id uuid; n bigint;
 item jsonb; product public.restaurant_products%ROWTYPE; item_name text; unit text; category text; reason text;
 qty numeric; cost numeric; idx integer:=0; items jsonb:='[]'; issues jsonb:='[]'; criterion jsonb;
BEGIN
 IF p_request_id IS NULL OR p_date IS NULL OR p_date NOT BETWEEN day AND day+30 OR p_auto IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('status','invalid'); END IF;
 IF jsonb_array_length(p_items)>50 OR octet_length(p_items::text)>28000 OR (p_auto AND jsonb_array_length(p_items)<>0) OR (NOT p_auto AND jsonb_array_length(p_items)=0) THEN RETURN jsonb_build_object('status','invalid'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-market:'||p_business_id||':'||p_request_id,0));
 SELECT d.list_id,d.criterion INTO list_id,criterion FROM itudoo_ai_pilot_private.market_draft_requests d
 WHERE d.business_id=p_business_id AND d.request_id=p_request_id;
 IF FOUND THEN
  SELECT * INTO ref FROM public.restaurant_market_lists r WHERE r.id=list_id AND r.business_id=p_business_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','discarded'); END IF;
  IF ref.validated_at IS NOT NULL OR ref.purchase_id IS NOT NULL THEN RETURN jsonb_build_object('status','validated'); END IF;
  RETURN jsonb_build_object('status','draft','list_id',list_id,'date',ref.planned_on,'lines',ref.lines,'supplier',ref.preferred_supplier_name,'criterion',criterion,'already',true);
 END IF;
 IF nullif(btrim(p_supplier_name),'') IS NOT NULL THEN
  IF length(btrim(p_supplier_name))>120 THEN RETURN jsonb_build_object('status','needs_input','issues',jsonb_build_array(jsonb_build_object('field','supplier','reason','invalid_supplier'))); END IF;
  SELECT count(*),min(s.id::text)::uuid INTO n,supplier_id FROM public.restaurant_suppliers s WHERE s.business_id=p_business_id
   AND itudoo_ai_pilot_private.stock_key(s.name)=itudoo_ai_pilot_private.stock_key(p_supplier_name);
  IF n<>1 THEN RETURN jsonb_build_object('status','needs_input','issues',jsonb_build_array(jsonb_build_object('field','supplier','reason',CASE WHEN n=0 THEN 'unknown_supplier' ELSE 'ambiguous_supplier' END))); END IF;
 END IF;
 IF p_auto THEN
  criterion:=jsonb_build_object('kind','recent_sales_cover','lookback_days',7,'target_days',3,'scope','tracked_resale_by_product_id','top_sales_limit',20,'sales_from',day-7,'sales_to',day-1,'default_category','kitchen');
  WITH demand AS (
   SELECT p.id,p.name,p.unit,greatest(0,ceil(s.sold_units*3/7)-coalesce(CASE WHEN m.track_stock THEN m.stock_qty::numeric ELSE p.inventory_qty END,0)) AS needed
   FROM public.get_restaurant_product_sales(p_business_id,day-7,day-1) s
   JOIN public.menu_items m ON m.business_id=p_business_id AND m.id::text=s.product_key
   JOIN public.restaurant_products p ON p.business_id=m.business_id AND p.menu_item_id=m.id
   WHERE p.kind='resale' AND NOT p.purchase_by_weight AND (m.track_stock OR p.track_inventory)
    AND lower(btrim(p.unit)) IN ('un','unidade','unidades') AND s.sold_units>0
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('product_id',d.id,'quantity',d.needed,'category','kitchen','line_total',null) ORDER BY d.name,d.id),'[]') INTO items
  FROM demand d WHERE d.needed BETWEEN 0.001 AND 999999;
 ELSE
  criterion:=jsonb_build_object('kind','requested_items','default_category','kitchen');
  FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
   idx:=idx+1; reason:=NULL; item_name:=btrim(item->>'name'); unit:=nullif(btrim(item->>'unit'),'');
   category:=coalesce(item->>'category','kitchen');
   IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR item_name IS NULL OR length(item_name) NOT BETWEEN 1 AND 120
    OR jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number' OR item->>'quantity' !~ '^[0-9]{1,6}([.][0-9]{1,3})?$'
    OR category NOT IN ('kitchen','bar') OR (item->>'line_total' IS NOT NULL AND (jsonb_typeof(item->'line_total') IS DISTINCT FROM 'number' OR item->>'line_total' !~ '^[0-9]{1,8}$'))
   THEN reason:='invalid_line';
   ELSE
    qty:=(item->>'quantity')::numeric; cost:=(item->>'line_total')::numeric;
    SELECT count(*) INTO n FROM public.restaurant_products p WHERE p.business_id=p_business_id AND itudoo_ai_pilot_private.stock_key(p.name)=itudoo_ai_pilot_private.stock_key(item_name);
    IF qty<0.001 THEN reason:='invalid_quantity';
    ELSIF n<>1 THEN reason:=CASE WHEN n=0 THEN 'unknown_product' ELSE 'ambiguous_product' END;
    ELSE
     SELECT * INTO product FROM public.restaurant_products p WHERE p.business_id=p_business_id AND itudoo_ai_pilot_private.stock_key(p.name)=itudoo_ai_pilot_private.stock_key(item_name);
     IF unit IS NOT NULL AND itudoo_ai_pilot_private.stock_key(unit)<>itudoo_ai_pilot_private.stock_key(CASE WHEN product.purchase_by_weight THEN 'kg' ELSE product.unit END) THEN reason:='unit_mismatch';
     ELSIF EXISTS (SELECT FROM jsonb_array_elements(items) e WHERE e->>'product_id'=product.id::text AND e->>'category'=category) THEN reason:='duplicate_product';
     ELSE items:=items||jsonb_build_array(jsonb_build_object('product_id',product.id,'quantity',qty,'category',category,'line_total',cost)); END IF;
    END IF;
   END IF;
   IF reason IS NOT NULL THEN issues:=issues||jsonb_build_array(jsonb_build_object('line',idx,'reason',reason)); END IF;
  END LOOP;
 END IF;
 IF jsonb_array_length(issues)>0 THEN RETURN jsonb_build_object('status','needs_input','issues',issues); END IF;
 IF jsonb_array_length(items)=0 THEN RETURN jsonb_build_object('status','empty','criterion',criterion); END IF;
 list_id:=gen_random_uuid();
 PERFORM public.save_restaurant_market_list(list_id,p_business_id,p_date,items,supplier_id);
 INSERT INTO itudoo_ai_pilot_private.market_draft_requests(business_id,request_id,list_id,criterion) VALUES(p_business_id,p_request_id,list_id,criterion);
 SELECT * INTO ref FROM public.restaurant_market_lists r WHERE r.id=list_id AND r.business_id=p_business_id;
 RETURN jsonb_build_object('status','draft','list_id',list_id,'date',ref.planned_on,'lines',ref.lines,'supplier',ref.preferred_supplier_name,'criterion',criterion);
END;
$$;
CREATE FUNCTION public.itudoo_ai_delete_market_draft(p_business_id uuid,p_list_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM itudoo_ai_pilot_private.require_phase1_owner(p_business_id);
 IF NOT EXISTS (SELECT FROM itudoo_ai_pilot_private.market_draft_requests d WHERE d.business_id=p_business_id AND d.list_id=p_list_id)
 THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 DELETE FROM public.restaurant_market_lists r WHERE r.id=p_list_id AND r.business_id=p_business_id AND r.validated_at IS NULL AND r.purchase_id IS NULL AND r.bought_on IS NULL;
 IF FOUND THEN RETURN jsonb_build_object('status','deleted'); END IF;
 RETURN jsonb_build_object('status','unavailable');
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_create_market_draft(uuid,uuid,date,boolean,jsonb,text),public.itudoo_ai_delete_market_draft(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_create_market_draft(uuid,uuid,date,boolean,jsonb,text),public.itudoo_ai_delete_market_draft(uuid,uuid) TO authenticated;
