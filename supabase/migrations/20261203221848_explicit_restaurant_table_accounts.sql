CREATE FUNCTION public.assign_restaurant_table_account(p_order_id uuid, p_account_order_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  origin public.orders%ROWTYPE;
  destination public.orders%ROWTYPE;
  account_id uuid;
BEGIN
  SELECT * INTO origin FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT coalesce(public.has_restaurant_permission(origin.business_id,'orders'),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_checkout:' || origin.business_id,0));
  SELECT * INTO origin FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR origin.source IS DISTINCT FROM 'manual'
    OR origin.consumption_option IS DISTINCT FROM 'comer_no_local' OR origin.table_number IS NULL
    OR origin.status NOT IN ('novo','confirmado','em_preparacao','na_cozinha','pronto') THEN
    RAISE EXCEPTION 'O pedido precisa estar em aberto e ter uma mesa.';
  END IF;

  IF p_account_order_id IS NOT NULL THEN
    SELECT * INTO destination FROM public.orders WHERE id = p_account_order_id AND business_id = origin.business_id FOR UPDATE;
    IF NOT FOUND OR destination.id = origin.id OR destination.business_id IS DISTINCT FROM origin.business_id
      OR destination.source IS DISTINCT FROM 'manual' OR destination.consumption_option IS DISTINCT FROM 'comer_no_local'
      OR destination.table_number IS DISTINCT FROM origin.table_number
      OR destination.status NOT IN ('novo','confirmado','em_preparacao','na_cozinha','pronto') THEN
      RAISE EXCEPTION 'Escolhe uma conta em aberto da mesma mesa.';
    END IF;
    account_id := coalesce(destination.restaurant_group_id, gen_random_uuid());
    UPDATE public.orders SET restaurant_group_id = account_id WHERE id = destination.id;
  END IF;

  UPDATE public.orders SET restaurant_group_id = account_id WHERE id = origin.id;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_restaurant_table_account(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_restaurant_table_account(uuid,uuid) TO authenticated;

DO $migration$
DECLARE
  definition text;
  modified text;
  create_signature constant text :=
    'public.create_manual_order(uuid,jsonb,text,text,text,text,text,text,text,boolean,double precision,double precision,uuid,integer)';
BEGIN
  definition := pg_get_functiondef('public.confirm_restaurant_checkout(uuid,uuid[],numeric,text,numeric)'::regprocedure);
  modified := replace(definition,$old$        OR (o.consumption_option = 'comer_no_local' AND candidate.table_number = o.table_number)
        OR (o.consumption_option = 'para_levar' AND candidate.restaurant_group_id = o.restaurant_group_id)$old$,
    $new$        OR (candidate.restaurant_group_id = o.restaurant_group_id
          AND candidate.table_number IS NOT DISTINCT FROM o.table_number)$new$);
  IF modified = definition THEN RAISE EXCEPTION 'Checkout account anchor missing'; END IF;
  EXECUTE modified;

  definition := pg_get_functiondef('public.move_manual_order_table(uuid,integer)'::regprocedure);
  modified := replace(definition,'SET table_number = p_table_number',
    'SET table_number = p_table_number, restaurant_group_id = CASE
      WHEN o.table_number IS DISTINCT FROM p_table_number THEN NULL ELSE o.restaurant_group_id END');
  IF modified = definition THEN RAISE EXCEPTION 'Table move anchor missing'; END IF;
  EXECUTE modified;

  definition := pg_get_functiondef(create_signature::regprocedure);
  modified := replace(definition,'  RETURN v_order_id;', $new$  IF p_account_order_id IS NOT NULL THEN
    PERFORM public.assign_restaurant_table_account(v_order_id,p_account_order_id);
  END IF;
  RETURN v_order_id;$new$);
  IF modified = definition THEN RAISE EXCEPTION 'Manual order account anchor missing'; END IF;
  definition := modified;
  modified := replace(definition, ')' || chr(10) || ' RETURNS',
    ', p_account_order_id uuid DEFAULT NULL)' || chr(10) || ' RETURNS');
  IF modified = definition THEN RAISE EXCEPTION 'Manual order signature anchor missing'; END IF;
  EXECUTE 'DROP FUNCTION ' || create_signature;
  EXECUTE modified;
END
$migration$;

REVOKE ALL ON FUNCTION public.create_manual_order(uuid,jsonb,text,text,text,text,text,text,text,boolean,double precision,double precision,uuid,integer,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_manual_order(uuid,jsonb,text,text,text,text,text,text,text,boolean,double precision,double precision,uuid,integer,uuid)
  TO authenticated, service_role;
