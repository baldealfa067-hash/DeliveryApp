-- Reconciliation is explicit: do not merge or delete pre-existing duplicates.
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.restaurant_products GROUP BY business_id,itudoo_ai_pilot_private.stock_key(name) HAVING count(*)>1)
 THEN RAISE EXCEPTION 'Resolver nomes normalizados duplicados antes de instalar o índice do catálogo.' USING ERRCODE='23505'; END IF;
END;
$$;
-- Same normalization as stock lookup. Use only built-ins in the index expression
-- so ordinary authenticated catalogue writes do not require access to the private schema.
CREATE UNIQUE INDEX restaurant_products_business_normalized_name_uidx ON public.restaurant_products
 (business_id,lower(translate(btrim(name),'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç','AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc')));

CREATE TABLE itudoo_ai_pilot_private.stock_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.profiles(id),
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  request_id uuid NOT NULL,
  input jsonb NOT NULL,
  preview jsonb NOT NULL DEFAULT '[]',
  children jsonb NOT NULL DEFAULT '[]',
  expires_at timestamptz NOT NULL DEFAULT (now()+interval '15 minutes'),
  applied_at timestamptz,
  undone_at timestamptz,
  cancelled_at timestamptz,
  UNIQUE (business_id,actor_id,request_id)
);
ALTER TABLE itudoo_ai_pilot_private.stock_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON itudoo_ai_pilot_private.stock_batches FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE itudoo_ai_pilot_private.stock_batch_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 batch_id uuid NOT NULL REFERENCES itudoo_ai_pilot_private.stock_batches(id),
 event text NOT NULL CHECK (event IN ('prepared','applied','blocked','cancelled','undone','undo_blocked')),
 details jsonb NOT NULL DEFAULT '{}',
 at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE itudoo_ai_pilot_private.stock_batch_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON itudoo_ai_pilot_private.stock_batch_events FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION itudoo_ai_pilot_private.reject_stock_batch_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 RAISE EXCEPTION 'O histórico de lotes só aceita novos eventos.' USING ERRCODE='42501';
END;
$$;
REVOKE ALL ON FUNCTION itudoo_ai_pilot_private.reject_stock_batch_event_mutation() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER stock_batch_events_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
ON itudoo_ai_pilot_private.stock_batch_events FOR EACH STATEMENT
EXECUTE FUNCTION itudoo_ai_pilot_private.reject_stock_batch_event_mutation();


CREATE FUNCTION itudoo_ai_pilot_private.require_stock_batch_owner(p_business_id uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF actor IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false)
   OR NOT EXISTS(SELECT 1 FROM itudoo_ai_pilot_private.owners o WHERE o.business_id=p_business_id AND o.owner_id=actor AND o.enabled)
 THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
 RETURN actor;
END;
$$;
REVOKE ALL ON FUNCTION itudoo_ai_pilot_private.require_stock_batch_owner(uuid) FROM PUBLIC,anon,authenticated;

-- Preserve the existing single-action API but don't let it apply a batch component.
ALTER FUNCTION public.itudoo_ai_apply_stock_action(uuid,uuid) SET SCHEMA itudoo_ai_pilot_private;
REVOKE ALL ON FUNCTION itudoo_ai_pilot_private.itudoo_ai_apply_stock_action(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.itudoo_ai_apply_stock_action(p_business_id uuid,p_action_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM itudoo_ai_pilot_private.require_stock_batch_owner(p_business_id);
 IF EXISTS(SELECT 1 FROM itudoo_ai_pilot_private.stock_batches b WHERE b.business_id=p_business_id AND b.children @> jsonb_build_array(jsonb_build_object('id',p_action_id)))
 THEN RETURN jsonb_build_object('status','batch_only'); END IF;
 RETURN itudoo_ai_pilot_private.itudoo_ai_apply_stock_action(p_business_id,p_action_id);
END;
$$;

-- Separate opt-in from the existing assistant. New pilots and rollbacks fail closed.
ALTER TABLE itudoo_ai_pilot_private.owners
 ADD COLUMN phase1_enabled boolean NOT NULL DEFAULT false;
CREATE FUNCTION itudoo_ai_pilot_private.require_phase1_owner(p_business_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=itudoo_ai_pilot_private.require_stock_batch_owner(p_business_id);
BEGIN
 PERFORM 1 FROM itudoo_ai_pilot_private.owners o
 WHERE o.business_id=p_business_id AND o.owner_id=actor AND o.enabled AND o.phase1_enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Fase 1 desativada' USING ERRCODE='42501'; END IF;
 RETURN actor;
END;
$$;
REVOKE ALL ON FUNCTION itudoo_ai_pilot_private.require_phase1_owner(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.itudoo_ai_prepare_stock_batch(p_business_id uuid,p_request_id uuid,p_lines jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=itudoo_ai_pilot_private.require_phase1_owner(p_business_id);
 batch itudoo_ai_pilot_private.stock_batches%ROWTYPE; item jsonb; proposal jsonb;
 children jsonb:='[]'; preview jsonb:='[]'; names text[]:='{}'; targets text[]:='{}';
 seen text[]:='{}'; n text; u text; k text; a text; dest text; qty numeric; p_id uuid;
 valid boolean:=true; idx integer:=0;
BEGIN
 IF p_request_id IS NULL OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('status','invalid'); END IF;
 IF jsonb_array_length(p_lines) NOT BETWEEN 1 AND 10 OR octet_length(p_lines::text)>22000 THEN RETURN jsonb_build_object('status','invalid'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text,32));
 SELECT * INTO batch FROM itudoo_ai_pilot_private.stock_batches WHERE business_id=p_business_id AND actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN
  IF batch.input IS DISTINCT FROM p_lines THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
  RETURN jsonb_build_object('status',CASE WHEN batch.applied_at IS NOT NULL THEN 'applied' WHEN batch.cancelled_at IS NOT NULL THEN 'cancelled'
   WHEN batch.expires_at<=clock_timestamp() THEN 'expired' ELSE 'ready' END,'id',batch.id,'lines',batch.preview,'already',true);
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
  idx:=idx+1; n:=btrim(item->>'name'); u:=nullif(btrim(item->>'unit'),''); k:=item->>'kind'; a:=item->>'action'; dest:=btrim(item->>'new_name');
  qty:=CASE WHEN jsonb_typeof(item->'amount')='number' AND length(item->>'amount')<22 THEN (item->>'amount')::numeric END;
  p_id:=NULL;
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR NOT coalesce(char_length(n) BETWEEN 1 AND 120 AND n !~ '[[:cntrl:]]',false)
      OR coalesce(char_length(u),0)>30 OR NOT coalesce(a IN ('add_stock','rename_stock','create_stock'),false)
  THEN proposal:=jsonb_build_object('status','invalid');
  ELSIF a='create_stock' THEN
   IF NOT coalesce(char_length(u) BETWEEN 1 AND 30 AND u !~ '[[:cntrl:]]' AND k IN ('ingredient','resale','consumable')
        AND qty BETWEEN 0 AND 999999 AND qty=round(qty,3),false)
   THEN proposal:=jsonb_build_object('status','new_fields');
   ELSIF EXISTS(SELECT 1 FROM public.restaurant_products x WHERE x.business_id=p_business_id AND itudoo_ai_pilot_private.stock_key(x.name)=itudoo_ai_pilot_private.stock_key(n))
   THEN proposal:=jsonb_build_object('status','duplicate_name');
   ELSE proposal:=jsonb_build_object('status','ready','name',n,'unit',u,'kind',k,'before',0,'after',qty,'amount',qty,'action',a); END IF;
  ELSE
   proposal:=public.itudoo_ai_prepare_stock_action(p_business_id,a,n,qty,u,dest);
   IF proposal->>'status'='ready' THEN SELECT product_id INTO p_id FROM itudoo_ai_pilot_private.stock_actions WHERE id=(proposal->>'id')::uuid; END IF;
  END IF;
  IF proposal->>'status'='ready' THEN
   IF (p_id IS NOT NULL AND p_id::text=ANY(seen)) OR itudoo_ai_pilot_private.stock_key(n)=ANY(names)
      OR (a IN ('create_stock','rename_stock') AND itudoo_ai_pilot_private.stock_key(CASE WHEN a='create_stock' THEN n ELSE dest END)=ANY(targets))
   THEN
    IF p_id IS NOT NULL THEN DELETE FROM itudoo_ai_pilot_private.stock_actions WHERE id=(proposal->>'id')::uuid AND applied_at IS NULL; END IF;
    proposal:=jsonb_build_object('status','duplicate_line');
   ELSE
    names:=array_append(names,itudoo_ai_pilot_private.stock_key(n));
    IF p_id IS NOT NULL THEN seen:=array_append(seen,p_id::text); END IF;
    IF a IN ('create_stock','rename_stock') THEN targets:=array_append(targets,itudoo_ai_pilot_private.stock_key(CASE WHEN a='create_stock' THEN n ELSE dest END)); END IF;
    children:=children||jsonb_build_array(jsonb_build_object('id',proposal->'id','action',a,'item',proposal-'id'));
   END IF;
  END IF;
  valid:=valid AND proposal->>'status'='ready';
  preview:=preview||jsonb_build_array((proposal-'id')||jsonb_build_object('line',idx,'enteredName',n));
 END LOOP;
 IF NOT valid THEN
  DELETE FROM itudoo_ai_pilot_private.stock_actions WHERE id IN
   (SELECT (x->>'id')::uuid FROM jsonb_array_elements(children) x) AND applied_at IS NULL;
  RETURN jsonb_build_object('status','needs_input','lines',preview);
 END IF;
 INSERT INTO itudoo_ai_pilot_private.stock_batches(business_id,actor_id,request_id,input,preview,children)
 VALUES(p_business_id,actor,p_request_id,p_lines,preview,children) RETURNING * INTO batch;
 INSERT INTO itudoo_ai_pilot_private.stock_batch_events(batch_id,event) VALUES(batch.id,'prepared');
 RETURN jsonb_build_object('status','ready','id',batch.id,'lines',batch.preview);
END;
$$;

CREATE FUNCTION public.itudoo_ai_apply_stock_batch(p_business_id uuid,p_batch_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=itudoo_ai_pilot_private.require_phase1_owner(p_business_id);
 b itudoo_ai_pilot_private.stock_batches%ROWTYPE; child jsonb; info jsonb; result jsonb; new_product_id uuid; pos int:=0;
BEGIN
 SELECT * INTO b FROM itudoo_ai_pilot_private.stock_batches WHERE id=p_batch_id AND actor_id=actor AND business_id=p_business_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_found'); END IF;
 IF b.undone_at IS NOT NULL THEN RETURN jsonb_build_object('status','undone','id',b.id,'already',true); END IF;
 IF b.applied_at IS NOT NULL THEN RETURN jsonb_build_object('status','applied','id',b.id,'lines',b.preview,'at',b.applied_at,'already',true); END IF;
 IF b.cancelled_at IS NOT NULL THEN RETURN jsonb_build_object('status','cancelled'); END IF;
 IF b.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('status','expired'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::text,33));
 BEGIN
  FOR child IN SELECT value FROM jsonb_array_elements(b.children) LOOP
   pos:=pos+1;
   IF child->>'action'='create_stock' THEN
    info:=child->'item';
    IF EXISTS(SELECT 1 FROM public.restaurant_products x WHERE x.business_id=p_business_id AND itudoo_ai_pilot_private.stock_key(x.name)=itudoo_ai_pilot_private.stock_key(info->>'name'))
    THEN RAISE EXCEPTION 'stock batch stale' USING ERRCODE='PT409'; END IF;
    INSERT INTO public.restaurant_products(business_id,name,unit,kind,track_inventory)
    VALUES(p_business_id,info->>'name',info->>'unit',info->>'kind',true) RETURNING id INTO new_product_id;
    IF (info->>'amount')::numeric>0 THEN PERFORM public.adjust_restaurant_inventory(new_product_id,(info->>'amount')::numeric,'Entrada inicial confirmada no assistente',gen_random_uuid()); END IF;
   ELSE
    result:=itudoo_ai_pilot_private.itudoo_ai_apply_stock_action(p_business_id,(child->>'id')::uuid);
    IF result->>'status' IS DISTINCT FROM 'applied' OR coalesce((result->>'already')::boolean,false)
    THEN RAISE EXCEPTION 'stock batch stale' USING ERRCODE='PT409'; END IF;
   END IF;
  END LOOP;
  UPDATE itudoo_ai_pilot_private.stock_batches SET applied_at=clock_timestamp() WHERE id=b.id RETURNING * INTO b;
  INSERT INTO itudoo_ai_pilot_private.stock_batch_events(batch_id,event) VALUES(b.id,'applied');
 EXCEPTION WHEN SQLSTATE 'PT409' OR lock_not_available OR unique_violation THEN
  INSERT INTO itudoo_ai_pilot_private.stock_batch_events(batch_id,event,details) VALUES(b.id,'blocked',jsonb_build_object('line',pos));
  RETURN jsonb_build_object('status','changed','line',pos);
 END;
 RETURN jsonb_build_object('status','applied','id',b.id,'lines',b.preview,'at',b.applied_at);
END;
$$;

CREATE FUNCTION public.itudoo_ai_cancel_stock_batch(p_business_id uuid,p_batch_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=itudoo_ai_pilot_private.require_phase1_owner(p_business_id);
BEGIN
 UPDATE itudoo_ai_pilot_private.stock_batches SET cancelled_at=coalesce(cancelled_at,clock_timestamp())
 WHERE id=p_batch_id AND actor_id=actor AND business_id=p_business_id AND applied_at IS NULL AND cancelled_at IS NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_found'); END IF;
 UPDATE itudoo_ai_pilot_private.stock_actions SET expires_at=clock_timestamp() WHERE id IN
    (SELECT (c->>'id')::uuid FROM itudoo_ai_pilot_private.stock_batches b CROSS JOIN LATERAL jsonb_array_elements(b.children) c
     WHERE b.id=p_batch_id AND b.actor_id=actor AND b.business_id=p_business_id) AND applied_at IS NULL;
 INSERT INTO itudoo_ai_pilot_private.stock_batch_events(batch_id,event) VALUES(p_batch_id,'cancelled');
 RETURN jsonb_build_object('status','cancelled');
END;
$$;

CREATE FUNCTION itudoo_ai_pilot_private.stock_batch_can_undo(items jsonb,applied timestamptz,undone timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT applied IS NOT NULL AND undone IS NULL AND applied>now()-interval '15 minutes' AND NOT EXISTS(
  SELECT 1 FROM jsonb_array_elements(items) e WHERE e->>'action' IS DISTINCT FROM 'add_stock' OR coalesce((e->'item'->>'linkedMenuStock')::boolean,false)
 )
$$;
REVOKE ALL ON FUNCTION itudoo_ai_pilot_private.stock_batch_can_undo(jsonb,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.itudoo_ai_undo_stock_batch(p_business_id uuid,p_batch_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=itudoo_ai_pilot_private.require_phase1_owner(p_business_id);
 b itudoo_ai_pilot_private.stock_batches%ROWTYPE; a itudoo_ai_pilot_private.stock_actions%ROWTYPE;
 product public.restaurant_products%ROWTYPE; original public.restaurant_inventory_movements%ROWTYPE; child jsonb;
BEGIN
 SELECT * INTO b FROM itudoo_ai_pilot_private.stock_batches WHERE id=p_batch_id AND actor_id=actor AND business_id=p_business_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_found'); END IF;
 IF b.undone_at IS NOT NULL THEN RETURN jsonb_build_object('status','undone','already',true); END IF;
 IF NOT itudoo_ai_pilot_private.stock_batch_can_undo(b.children,b.applied_at,b.undone_at)
 THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::text,33));
 BEGIN
  FOR child IN SELECT value FROM jsonb_array_elements(b.children) LOOP
   SELECT * INTO STRICT a FROM itudoo_ai_pilot_private.stock_actions WHERE id=(child->>'id')::uuid AND business_id=p_business_id AND actor_id=actor;
   SELECT * INTO STRICT product FROM public.restaurant_products x WHERE id=a.product_id AND business_id=p_business_id FOR UPDATE;
   SELECT * INTO STRICT original FROM public.restaurant_inventory_movements x WHERE id=a.id AND business_id=p_business_id AND product_id=a.product_id;
   IF product.purchase_by_weight OR product.menu_item_id IS NOT NULL OR NOT product.track_inventory
     OR product.inventory_qty IS DISTINCT FROM (a.snapshot->>'after')::numeric
     OR product.unit IS DISTINCT FROM a.snapshot->>'unit'
     OR EXISTS(SELECT 1 FROM public.restaurant_inventory_movements x WHERE x.product_id=product.id AND x.business_id=p_business_id AND x.id<>original.id AND x.recorded_at>=original.recorded_at)
   THEN RAISE EXCEPTION 'stock changed' USING ERRCODE='PT409'; END IF;
   PERFORM public.adjust_restaurant_inventory(product.id,-original.delta,'Reversão confirmada do lote de stock',gen_random_uuid());
  END LOOP;
  UPDATE itudoo_ai_pilot_private.stock_batches SET undone_at=clock_timestamp() WHERE id=b.id;
  INSERT INTO itudoo_ai_pilot_private.stock_batch_events(batch_id,event) VALUES(b.id,'undone');
 EXCEPTION WHEN SQLSTATE 'PT409' OR lock_not_available OR no_data_found THEN
  INSERT INTO itudoo_ai_pilot_private.stock_batch_events(batch_id,event) VALUES(b.id,'undo_blocked');
  RETURN jsonb_build_object('status','changed');
 END;
 RETURN jsonb_build_object('status','undone','id',b.id);
END;
$$;
CREATE FUNCTION public.itudoo_ai_stock_batch_receipts(p_business_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=itudoo_ai_pilot_private.require_phase1_owner(p_business_id);
BEGIN
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.at DESC),'[]') FROM (
  SELECT id,preview AS lines,applied_at AS at,undone_at,itudoo_ai_pilot_private.stock_batch_can_undo(children,applied_at,undone_at) AS can_undo FROM itudoo_ai_pilot_private.stock_batches
  WHERE business_id=p_business_id AND actor_id=actor AND applied_at IS NOT NULL ORDER BY applied_at DESC LIMIT 25
 ) r);
END;
$$;

REVOKE ALL ON FUNCTION public.itudoo_ai_apply_stock_action(uuid,uuid),public.itudoo_ai_prepare_stock_batch(uuid,uuid,jsonb),public.itudoo_ai_apply_stock_batch(uuid,uuid),public.itudoo_ai_cancel_stock_batch(uuid,uuid),public.itudoo_ai_stock_batch_receipts(uuid),public.itudoo_ai_undo_stock_batch(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_apply_stock_action(uuid,uuid),public.itudoo_ai_prepare_stock_batch(uuid,uuid,jsonb),public.itudoo_ai_apply_stock_batch(uuid,uuid),public.itudoo_ai_cancel_stock_batch(uuid,uuid),public.itudoo_ai_stock_batch_receipts(uuid),public.itudoo_ai_undo_stock_batch(uuid,uuid) TO authenticated;
