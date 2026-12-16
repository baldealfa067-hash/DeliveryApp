CREATE TABLE itudoo_ai_pilot_private.stock_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.restaurant_products(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('add_stock','rename_stock')),
  snapshot jsonb NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now()+interval '15 minutes'),
  applied_at timestamptz
);
ALTER TABLE itudoo_ai_pilot_private.stock_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON itudoo_ai_pilot_private.stock_actions FROM PUBLIC,anon,authenticated;
CREATE INDEX ai_stock_actions_pending ON itudoo_ai_pilot_private.stock_actions (actor_id,expires_at) WHERE applied_at IS NULL;

CREATE FUNCTION itudoo_ai_pilot_private.stock_key(p_value text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT lower(translate(btrim(p_value),'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç','AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc'))
$$;
REVOKE ALL ON FUNCTION itudoo_ai_pilot_private.stock_key(text) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.itudoo_ai_prepare_stock_action(p_business_id uuid,p_action text,p_name text,p_amount numeric,p_unit text,p_new_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid:=auth.uid(); product public.restaurant_products%ROWTYPE; menu public.menu_items%ROWTYPE;
 matches uuid[]; proposed jsonb; action_id uuid; current_qty numeric; linked boolean;
BEGIN
 IF actor IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false)
   OR NOT EXISTS(SELECT 1 FROM itudoo_ai_pilot_private.owners a WHERE a.business_id=p_business_id AND a.owner_id=actor AND a.enabled)
 THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
 IF NOT coalesce(char_length(btrim(p_name)) BETWEEN 1 AND 120 AND p_action IN ('rename_stock','add_stock'),false)
 THEN RETURN jsonb_build_object('status','invalid'); END IF;
 SELECT array_agg(p.id) INTO matches FROM public.restaurant_products p WHERE p.business_id=p_business_id
   AND itudoo_ai_pilot_private.stock_key(p.name)=itudoo_ai_pilot_private.stock_key(p_name);
 IF coalesce(cardinality(matches),0)<>1 THEN RETURN jsonb_build_object('status','product_match'); END IF;
 SELECT * INTO STRICT product FROM public.restaurant_products WHERE id=matches[1] AND business_id=p_business_id;
 IF p_action='add_stock' THEN
   IF NOT coalesce(p_amount>0 AND p_amount<=999999 AND p_amount=round(p_amount,3),false)
      OR(p_unit IS NOT NULL AND itudoo_ai_pilot_private.stock_key(p_unit)<>itudoo_ai_pilot_private.stock_key(product.unit)
         AND NOT (itudoo_ai_pilot_private.stock_key(p_unit) IN ('un','unidade','unidades','unit','units','unite','unites')
                  AND itudoo_ai_pilot_private.stock_key(product.unit) IN ('un','unidade','unidades','unit','units','unite','unites')))
   THEN RETURN jsonb_build_object('status','quantity_unit','unit',product.unit); END IF;
   SELECT * INTO menu FROM public.menu_items m WHERE m.id=product.menu_item_id AND m.business_id=p_business_id;
   linked:=coalesce(menu.track_stock,false);
   IF NOT (linked OR product.track_inventory) THEN RETURN jsonb_build_object('status','untracked'); END IF;
   IF (linked OR product.purchase_by_weight) AND p_amount<>trunc(p_amount)
   THEN RETURN jsonb_build_object('status','quantity_unit','unit',product.unit); END IF;
   current_qty:=CASE WHEN linked THEN coalesce(menu.stock_qty,0) ELSE product.inventory_qty END;
   IF linked AND current_qty+p_amount>2147483647 THEN RETURN jsonb_build_object('status','invalid'); END IF;
   proposed:=jsonb_build_object('name',product.name,'unit',product.unit,'amount',p_amount,'before',current_qty,'after',current_qty+p_amount,'linkedMenuStock',linked,'productMenu',product.menu_item_id,'weighted',product.purchase_by_weight);
 ELSE
   p_new_name:=btrim(p_new_name);
   IF NOT coalesce(char_length(p_new_name) BETWEEN 1 AND 120 AND p_new_name!~'[[:cntrl:]]' AND p_new_name<>product.name,false)
   THEN RETURN jsonb_build_object('status','invalid'); END IF;
   IF EXISTS(SELECT 1 FROM public.restaurant_products c WHERE c.business_id=p_business_id AND c.id<>product.id
       AND itudoo_ai_pilot_private.stock_key(c.name)=itudoo_ai_pilot_private.stock_key(p_new_name))
   THEN RETURN jsonb_build_object('status','duplicate_name'); END IF;
   proposed:=jsonb_build_object('name',product.name,'newName',p_new_name);
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text,32));
 DELETE FROM itudoo_ai_pilot_private.stock_actions WHERE actor_id=actor AND applied_at IS NULL AND expires_at<=clock_timestamp();
 IF (SELECT count(*) FROM itudoo_ai_pilot_private.stock_actions a WHERE a.actor_id=actor AND a.applied_at IS NULL)>=12
 THEN RETURN jsonb_build_object('status','limit'); END IF;
 INSERT INTO itudoo_ai_pilot_private.stock_actions(business_id,actor_id,product_id,action,snapshot)
 VALUES(p_business_id,actor,product.id,p_action,proposed) RETURNING id INTO action_id;
 RETURN jsonb_build_object('status','ready','id',action_id,'action',p_action)|| (proposed-'productMenu'-'weighted');
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_prepare_stock_action(uuid,text,text,numeric,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_prepare_stock_action(uuid,text,text,numeric,text,text) TO authenticated;

CREATE FUNCTION public.itudoo_ai_apply_stock_action(p_business_id uuid,p_action_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); a itudoo_ai_pilot_private.stock_actions%ROWTYPE;
 product public.restaurant_products%ROWTYPE; menu public.menu_items%ROWTYPE; linked boolean; actual numeric;
BEGIN
 IF actor IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false)
   OR NOT EXISTS(SELECT 1 FROM itudoo_ai_pilot_private.owners o WHERE o.business_id=p_business_id AND o.owner_id=actor AND o.enabled)
 THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM itudoo_ai_pilot_private.stock_actions x WHERE x.id=p_action_id AND x.business_id=p_business_id AND x.actor_id=actor FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_found'); END IF;
 IF a.applied_at IS NOT NULL THEN RETURN jsonb_build_object('status','applied','already',true); END IF;
 IF a.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('status','expired'); END IF;
 IF a.action='rename_stock' THEN PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::text,33)); END IF;
 SELECT * INTO product FROM public.restaurant_products p WHERE p.id=a.product_id AND p.business_id=p_business_id FOR UPDATE;
 IF NOT FOUND OR product.name IS DISTINCT FROM a.snapshot->>'name' THEN RETURN jsonb_build_object('status','changed'); END IF;
 IF a.action='add_stock' THEN
   SELECT * INTO menu FROM public.menu_items m WHERE m.id=product.menu_item_id AND m.business_id=p_business_id FOR UPDATE NOWAIT;
   linked:=coalesce(menu.track_stock,false);
   actual:=CASE WHEN linked THEN coalesce(menu.stock_qty,0) ELSE product.inventory_qty END;
   IF (NOT linked AND NOT product.track_inventory) OR linked IS DISTINCT FROM (a.snapshot->>'linkedMenuStock')::boolean
      OR product.menu_item_id IS DISTINCT FROM (a.snapshot->>'productMenu')::uuid
      OR product.purchase_by_weight IS DISTINCT FROM (a.snapshot->>'weighted')::boolean
      OR actual IS DISTINCT FROM (a.snapshot->>'before')::numeric OR product.unit IS DISTINCT FROM a.snapshot->>'unit'
   THEN RETURN jsonb_build_object('status','changed'); END IF;
   PERFORM public.adjust_restaurant_inventory(product.id,(a.snapshot->>'amount')::numeric,'Entrada confirmada no assistente OpenAI',a.id);
 ELSE
   IF EXISTS(SELECT 1 FROM public.restaurant_products c WHERE c.business_id=p_business_id AND c.id<>product.id
      AND itudoo_ai_pilot_private.stock_key(c.name)=itudoo_ai_pilot_private.stock_key(a.snapshot->>'newName'))
   THEN RETURN jsonb_build_object('status','duplicate_name'); END IF;
   UPDATE public.restaurant_products SET name=a.snapshot->>'newName' WHERE id=product.id AND business_id=p_business_id;
 END IF;
 UPDATE itudoo_ai_pilot_private.stock_actions SET applied_at=clock_timestamp() WHERE id=a.id;
 RETURN jsonb_build_object('status','applied');
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_apply_stock_action(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_apply_stock_action(uuid,uuid) TO authenticated;
