CREATE TABLE public.restaurant_tables (
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  table_number integer NOT NULL CHECK (table_number > 0),
  PRIMARY KEY (business_id, table_number)
);

ALTER TABLE public.restaurant_tables ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_tables FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.restaurant_tables TO authenticated;
CREATE POLICY restaurant_team_reads_tables ON public.restaurant_tables
  FOR SELECT TO authenticated USING (public.has_restaurant_permission(business_id, 'orders'));
CREATE POLICY restaurant_owner_inserts_tables ON public.restaurant_tables
  FOR INSERT TO authenticated WITH CHECK (public.is_business_owner(business_id));

-- Keep the table numbers a restaurant has already used.
INSERT INTO public.restaurant_tables(business_id, table_number)
SELECT DISTINCT business_id, table_number FROM public.orders
WHERE business_id IS NOT NULL AND table_number IS NOT NULL AND source='manual';

CREATE INDEX restaurant_open_table_orders_idx ON public.orders (business_id,table_number)
WHERE source='manual' AND consumption_option='comer_no_local' AND payment_status='pendente'
  AND status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto');

CREATE FUNCTION public.restaurant_table_occupied(p_business_id uuid,p_table_number integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.business_id=p_business_id AND o.table_number=p_table_number
      AND o.source='manual' AND o.consumption_option='comer_no_local'
      AND o.status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto')
      AND o.payment_status='pendente'
  );
$$;

CREATE FUNCTION public.get_restaurant_tables(p_business_id uuid)
RETURNS TABLE(table_number integer, occupied boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT t.table_number, public.restaurant_table_occupied(t.business_id,t.table_number)
  FROM public.restaurant_tables t
  WHERE t.business_id=p_business_id AND auth.uid() IS NOT NULL
    AND public.has_restaurant_permission(t.business_id,'orders')
  ORDER BY t.table_number;
$$;

REVOKE ALL ON FUNCTION public.restaurant_table_occupied(uuid,integer), public.get_restaurant_tables(uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_restaurant_tables(uuid) TO authenticated;

DO $migration$
DECLARE
  definition text;
  anchor text := '  v_order_id := public.create_manual_order_internal(';
BEGIN
  definition := pg_get_functiondef(
    'public.create_manual_order(uuid,jsonb,text,text,text,text,text,text,text,boolean,double precision,double precision,uuid,integer,uuid)'::regprocedure
  );
  IF strpos(definition, anchor)=0
    OR strpos(definition,'pg_advisory_xact_lock(hashtextextended(''restaurant_checkout:'' || p_business_id,0))')=0 THEN
    RAISE EXCEPTION 'Unexpected manual order function';
  END IF;
  EXECUTE replace(definition, anchor, $body$  IF p_consumption_option='comer_no_local' AND p_table_number IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.restaurant_tables WHERE business_id=p_business_id
  ) THEN
    IF NOT EXISTS (SELECT 1 FROM public.restaurant_tables
      WHERE business_id=p_business_id AND table_number=p_table_number) THEN
      RAISE EXCEPTION 'Escolhe uma mesa configurada.' USING ERRCODE='PT409';
    END IF;
    IF public.restaurant_table_occupied(p_business_id,p_table_number) AND NOT EXISTS (
      SELECT 1 FROM public.orders o WHERE o.id=p_account_order_id AND o.business_id=p_business_id
        AND o.table_number=p_table_number AND o.source='manual' AND o.consumption_option='comer_no_local'
        AND o.status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto') AND o.payment_status='pendente'
    ) THEN
      RAISE EXCEPTION 'A mesa está ocupada. Escolhe outra mesa ou a conta aberta.' USING ERRCODE='PT409';
    END IF;
  END IF;

  v_order_id := public.create_manual_order_internal($body$);

  anchor := '  UPDATE public.orders AS o SET table_number=p_table_number';
  definition := pg_get_functiondef('public.move_manual_order_table(uuid,integer)'::regprocedure);
  IF strpos(definition,anchor)=0 THEN RAISE EXCEPTION 'Unexpected table move function'; END IF;
  EXECUTE replace(definition,anchor,$body$  IF origin.table_number IS NOT DISTINCT FROM p_table_number THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.restaurant_tables WHERE business_id=origin.business_id) AND (
    NOT EXISTS (SELECT 1 FROM public.restaurant_tables WHERE business_id=origin.business_id AND table_number=p_table_number)
    OR public.restaurant_table_occupied(origin.business_id,p_table_number)
  ) THEN
    RAISE EXCEPTION 'Escolhe uma mesa livre.' USING ERRCODE='PT409';
  END IF;

  UPDATE public.orders AS o SET table_number=p_table_number$body$);
  anchor := '      AND o.consumption_option IN (''comer_no_local'',''para_levar'')';
  definition := pg_get_functiondef('public.get_restaurant_cashier_queue(uuid)'::regprocedure);
  IF strpos(definition,anchor)=0 THEN RAISE EXCEPTION 'Unexpected cashier queue function'; END IF;
  EXECUTE replace(definition,anchor,anchor || chr(10)
    || '      AND (o.consumption_option <> ''comer_no_local'' OR o.table_number IS NOT NULL)');
END;
$migration$;
