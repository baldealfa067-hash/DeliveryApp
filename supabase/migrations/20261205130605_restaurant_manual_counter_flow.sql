-- Keep the existing permissions, checkout locking, receipt snapshots and order history.
DO $migration$
DECLARE
  edit record;
  definition text;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    ($sql$public.update_order_status(uuid,text,text,integer)$sql$, $sql$    IF NOT (p_new_status = ANY (v_allowed))$sql$, $sql$    IF NOT (p_new_status = ANY (v_allowed))
       AND NOT (p_new_status = 'concluido' AND v_is_owner
         AND v_consumption IN ('comer_no_local','para_levar')
         AND v_current_status IN ('novo','confirmado','em_preparacao','na_cozinha')
         AND EXISTS (
           SELECT 1 FROM public.restaurant_receipt_orders m
           JOIN public.orders o ON o.id=m.order_id
           WHERE m.order_id=p_order_id AND o.source='manual'
         ))$sql$),
    ($sql$public.confirm_restaurant_checkout(uuid,uuid[],numeric,text,numeric)$sql$, $sql$o.status <> 'pronto'$sql$, $sql$o.status NOT IN ('novo','confirmado','em_preparacao','na_cozinha','pronto') OR o.payment_status IS DISTINCT FROM 'pendente'$sql$),
    ($sql$public.confirm_restaurant_checkout(uuid,uuid[],numeric,text,numeric)$sql$, $sql$member.status <> 'pronto' OR member.payment_status$sql$, $sql$member.payment_status$sql$),
    ($sql$public.confirm_restaurant_checkout(uuid,uuid[],numeric,text,numeric)$sql$, $sql$A conta não está pronta ou já foi fechada.$sql$, $sql$A conta não está aberta para pagamento.$sql$),
    ($sql$public.confirm_restaurant_checkout(uuid,uuid[],numeric,text,numeric)$sql$, $sql$Verifica se todos os pedidos estão prontos e por pagar.$sql$, $sql$Verifica se todos os pedidos estão por pagar.$sql$),
    ($sql$public.confirm_restaurant_checkout(uuid,uuid[],numeric,text,numeric)$sql$, $sql$  FOREACH p_order_id IN ARRAY members LOOP$sql$, $sql$  UPDATE public.orders SET payment_status='validado' WHERE id=ANY(members);
  FOREACH p_order_id IN ARRAY members LOOP$sql$),
    ($sql$public.charge_restaurant_cashier_orders(uuid,uuid,uuid[],numeric,text,numeric,text)$sql$, $sql$member.status IS DISTINCT FROM 'pronto'$sql$, $sql$member.status NOT IN ('novo','confirmado','em_preparacao','na_cozinha','pronto')$sql$),
    ($sql$public.charge_restaurant_cashier_orders(uuid,uuid,uuid[],numeric,text,numeric,text)$sql$, $sql$      OR member.consumption_option NOT IN ('comer_no_local','para_levar')$sql$, $sql$      OR member.consumption_option NOT IN ('comer_no_local','para_levar')
      OR (member.consumption_option='comer_no_local' AND member.table_number IS NULL)$sql$),
    ($sql$public.charge_restaurant_cashier_orders(uuid,uuid,uuid[],numeric,text,numeric,text)$sql$, $sql$  FOREACH order_id_to_close IN ARRAY members LOOP$sql$, $sql$  UPDATE public.orders SET payment_status='validado' WHERE id=ANY(members);
  FOREACH order_id_to_close IN ARRAY members LOOP$sql$),
    ($sql$public.get_restaurant_cashier_queue(uuid)$sql$, $sql$o.status='pronto'$sql$, $sql$o.status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto')$sql$),
    ($sql$public.get_restaurant_cashier_queue(uuid)$sql$, $sql$nullif(u.phone,''),u.email::text$sql$, $sql$nullif(u.phone,''),regexp_replace(u.email::text, '^r([0-9]+)@deliveryapp[.]gw$', '\1')$sql$)
  ) AS edits(signature, old_sql, new_sql)
  LOOP
    definition := pg_get_functiondef(edit.signature::regprocedure);
    IF strpos(definition, edit.old_sql) = 0 THEN
      RAISE EXCEPTION 'Expected definition not found for %', edit.signature;
    END IF;
    EXECUTE replace(definition, edit.old_sql, edit.new_sql);
  END LOOP;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.move_manual_order_table(p_order_id uuid, p_table_number integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  origin public.orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR p_table_number IS NULL OR p_table_number <= 0 THEN
    RETURN false;
  END IF;

  SELECT * INTO origin FROM public.orders WHERE id=p_order_id;
  IF NOT FOUND OR NOT (coalesce(public.has_restaurant_permission(origin.business_id,'orders'),false)
    OR coalesce(public.has_role(auth.uid(),'admin'),false)) THEN
    RETURN false;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_checkout:' || origin.business_id,0));
  SELECT * INTO origin FROM public.orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND OR origin.source IS DISTINCT FROM 'manual'
    OR origin.consumption_option IS DISTINCT FROM 'comer_no_local'
    OR origin.status NOT IN ('novo','confirmado','em_preparacao','na_cozinha','pronto')
    OR origin.payment_status IS DISTINCT FROM 'pendente' THEN
    RETURN false;
  END IF;

  UPDATE public.orders AS o SET table_number=p_table_number
  WHERE o.business_id=origin.business_id AND o.source='manual' AND o.consumption_option='comer_no_local'
    AND o.status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto') AND o.payment_status='pendente'
    AND (o.id=origin.id OR (origin.restaurant_group_id IS NOT NULL
      AND o.restaurant_group_id=origin.restaurant_group_id AND o.table_number IS NOT DISTINCT FROM origin.table_number));
  RETURN FOUND;
END;
$$;
