-- Atomic, draft-only edits against the exact snapshot seen by the conversation.
CREATE TABLE itudoo_ai_pilot_private.market_draft_edits (
 business_id uuid NOT NULL,
 request_id uuid NOT NULL,
 list_id uuid NOT NULL REFERENCES public.restaurant_market_lists(id) ON DELETE CASCADE,
 edits jsonb NOT NULL,
 focus text,
 PRIMARY KEY(business_id,request_id)
);
CREATE INDEX market_draft_edits_list ON itudoo_ai_pilot_private.market_draft_edits(list_id);
ALTER TABLE itudoo_ai_pilot_private.market_draft_edits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON itudoo_ai_pilot_private.market_draft_edits FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.itudoo_ai_edit_market_draft(
 p_business_id uuid, p_list_id uuid, p_request_id uuid, p_before jsonb, p_edits jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid:=itudoo_ai_pilot_private.require_phase1_owner(p_business_id);
 ref public.restaurant_market_lists%ROWTYPE;
 prior record; e jsonb; old jsonb; items jsonb;
 product public.restaurant_products%ROWTYPE;
 k text; op text; cat text; u text; n integer; i integer:=0; q numeric; next_qty numeric; focus text;
BEGIN
 IF p_list_id IS NULL OR p_request_id IS NULL OR jsonb_typeof(p_before) IS DISTINCT FROM 'array'
 OR jsonb_typeof(p_edits) IS DISTINCT FROM 'array' OR octet_length(p_before::text)>96000
 OR octet_length(p_edits::text)>12000 OR jsonb_array_length(p_edits) NOT BETWEEN 1 AND 10 THEN
  RETURN jsonb_build_object('status','invalid');
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-market:'||p_business_id||':'||p_request_id,0));
 IF NOT EXISTS (SELECT 1 FROM itudoo_ai_pilot_private.market_draft_requests d WHERE d.business_id=p_business_id AND d.list_id=p_list_id)
 THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 SELECT * INTO ref FROM public.restaurant_market_lists r WHERE r.business_id=p_business_id AND r.id=p_list_id FOR UPDATE;
 IF NOT FOUND OR ref.validated_at IS NOT NULL OR ref.purchase_id IS NOT NULL OR ref.bought_on IS NOT NULL
 THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 SELECT d.list_id,d.edits,d.focus INTO prior FROM itudoo_ai_pilot_private.market_draft_edits d
 WHERE d.business_id=p_business_id AND d.request_id=p_request_id;
 IF FOUND THEN
  IF prior.list_id<>p_list_id OR prior.edits IS DISTINCT FROM p_edits THEN
   RETURN jsonb_build_object('status','invalid');
  END IF;
  RETURN jsonb_build_object('status','draft','list_id',ref.id,'date',ref.planned_on,'lines',ref.lines,
   'supplier',ref.preferred_supplier_name,'focus',prior.focus,'already',true);
 END IF;
 IF ref.lines IS DISTINCT FROM p_before THEN
  RETURN jsonb_build_object('status','stale','list_id',ref.id,'date',ref.planned_on,'lines',ref.lines,'supplier',ref.preferred_supplier_name);
 END IF;
 items:=ref.lines;
 FOR e IN SELECT value FROM jsonb_array_elements(p_edits) LOOP
  i:=i+1; op:=e->>'operation'; k:=e->>'name'; cat:=e->>'category'; u:=nullif(btrim(e->>'unit'),'');
  IF op IS NULL OR op NOT IN ('add','subtract','set','remove') OR k IS NULL OR length(btrim(k)) NOT BETWEEN 1 AND 120
   OR (cat IS NOT NULL AND cat NOT IN ('kitchen','bar')) OR
   (op<>'remove' AND (jsonb_typeof(e->'quantity') IS DISTINCT FROM 'number' OR e->>'quantity' !~ '^[0-9]{1,6}([.][0-9]{1,3})?$')) THEN
   RETURN jsonb_build_object('status','needs_input','reason','invalid_line','line',i);
  END IF;
  k:=itudoo_ai_pilot_private.stock_key(k);
  SELECT * INTO product FROM public.restaurant_products p WHERE p.business_id=p_business_id AND itudoo_ai_pilot_private.stock_key(p.name)=k;
  IF NOT FOUND THEN
   k:=CASE k WHEN 'aguas' THEN 'agua' WHEN 'ovos' THEN 'ovo' WHEN 'cebolas' THEN 'cebola'
    WHEN 'tomates' THEN 'tomate' WHEN 'limoes' THEN 'limao' WHEN 'garrafas' THEN 'garrafa' WHEN 'copos' THEN 'copo' ELSE NULL END;
   SELECT * INTO product FROM public.restaurant_products p WHERE p.business_id=p_business_id AND itudoo_ai_pilot_private.stock_key(p.name)=k;
  END IF;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','needs_input','reason','unknown_product','line',i); END IF;
  IF u IS NOT NULL AND itudoo_ai_pilot_private.stock_key(u)<>itudoo_ai_pilot_private.stock_key(CASE WHEN product.purchase_by_weight THEN 'kg' ELSE product.unit END)
   AND NOT (NOT product.purchase_by_weight AND itudoo_ai_pilot_private.stock_key(u) IN ('un','unidade','unidades','unit','units','unite','unites')
   AND itudoo_ai_pilot_private.stock_key(product.unit) IN ('un','unidade','unidades','unit','units','unite','unites'))
  THEN RETURN jsonb_build_object('status','needs_input','reason','unit_mismatch','line',i); END IF;
  SELECT count(*), (jsonb_agg(x)->0) INTO n,old FROM jsonb_array_elements(items) x WHERE x->>'product_id'=product.id::text AND (cat IS NULL OR x->>'category'=cat);
  IF n>1 THEN RETURN jsonb_build_object('status','needs_input','reason','category','line',i); END IF;
  IF n=0 AND op IN ('subtract','remove') THEN RETURN jsonb_build_object('status','needs_input','reason','not_in_list','line',i); END IF;
  cat:=coalesce(cat,old->>'category','kitchen');
  q:=CASE WHEN op='remove' THEN 0 ELSE (e->>'quantity')::numeric END;
  next_qty:=CASE op WHEN 'add' THEN coalesce((old->>'quantity')::numeric,0)+q
   WHEN 'subtract' THEN (old->>'quantity')::numeric-q ELSE q END;
  IF (op<>'remove' AND q<0.001) OR next_qty NOT BETWEEN 0 AND 999999 THEN
   RETURN jsonb_build_object('status','needs_input','reason','quantity','line',i);
  END IF;
  IF old->>'line_total' IS NOT NULL AND next_qty>0 AND next_qty<>(old->>'quantity')::numeric THEN
   RETURN jsonb_build_object('status','needs_input','reason','priced_line','line',i);
  END IF;
  focus:=CASE WHEN next_qty>0 THEN product.name ELSE NULL END;
  SELECT coalesce(jsonb_agg(x),'[]'::jsonb) INTO items FROM jsonb_array_elements(items) x
   WHERE NOT (x->>'product_id'=product.id::text AND x->>'category'=cat);
  IF next_qty>0 THEN
   items:=items||jsonb_build_array(jsonb_build_object('product_id',product.id,'quantity',next_qty,'category',cat,'line_total',old->'line_total'));
  END IF;
 END LOOP;
 IF jsonb_array_length(items)=0 THEN RETURN jsonb_build_object('status','would_empty'); END IF;
 PERFORM public.save_restaurant_market_list(ref.id,p_business_id,ref.planned_on,items,ref.preferred_supplier_id);
 INSERT INTO itudoo_ai_pilot_private.market_draft_edits(business_id,request_id,list_id,edits,focus)
 VALUES(p_business_id,p_request_id,ref.id,p_edits,focus);
 SELECT * INTO ref FROM public.restaurant_market_lists r WHERE r.business_id=p_business_id AND r.id=p_list_id;
 RETURN jsonb_build_object('status','draft','list_id',ref.id,'date',ref.planned_on,'lines',ref.lines,'supplier',ref.preferred_supplier_name,'focus',focus);
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_edit_market_draft(uuid,uuid,uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_edit_market_draft(uuid,uuid,uuid,jsonb,jsonb) TO authenticated;
