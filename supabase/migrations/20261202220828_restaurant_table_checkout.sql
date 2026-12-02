CREATE TABLE public.restaurant_order_receipts (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  recorded_by uuid NOT NULL,
  cashier_name text,
  orders jsonb NOT NULL,
  table_number integer,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  method text NOT NULL CHECK (method IN ('cash','orange_money')),
  total numeric NOT NULL CHECK (total >= 0),
  received numeric NOT NULL CHECK (received >= total),
  CHECK (method = 'cash' OR received = total)
);
CREATE INDEX restaurant_order_receipts_cashier_day
  ON public.restaurant_order_receipts (business_id, recorded_by, recorded_at);
ALTER TABLE public.restaurant_order_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_order_receipts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.restaurant_order_receipts TO authenticated;
CREATE POLICY "Order team reads receipts" ON public.restaurant_order_receipts FOR SELECT TO authenticated
  USING (public.has_restaurant_permission(business_id, 'orders'));

CREATE TABLE public.restaurant_cashier_counts (
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  recorded_by uuid NOT NULL,
  day date NOT NULL,
  counted_cash numeric NOT NULL CHECK (counted_cash >= 0),
  counted_orange numeric NOT NULL CHECK (counted_orange >= 0),
  expected_cash numeric NOT NULL,
  expected_orange numeric NOT NULL,
  sale_count bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (business_id, recorded_by, day)
);
ALTER TABLE public.restaurant_cashier_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_cashier_counts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.restaurant_cashier_counts TO authenticated;
CREATE POLICY "Cashier reads own counts" ON public.restaurant_cashier_counts FOR SELECT TO authenticated
  USING (recorded_by = (SELECT auth.uid()) AND public.has_restaurant_permission(business_id, 'orders'));

CREATE FUNCTION public.get_restaurant_cashier_day(p_business_id uuid,p_day date)
RETURNS TABLE(sale_count bigint,cash numeric,orange numeric,counted_cash numeric,counted_orange numeric,expected_cash numeric,expected_orange numeric,expected_sales bigint) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT totals.*, c.counted_cash, c.counted_orange, c.expected_cash, c.expected_orange, c.sale_count
  FROM (
    SELECT count(*), coalesce(sum(r.total) FILTER (WHERE r.method='cash'),0),
      coalesce(sum(r.total) FILTER (WHERE r.method='orange_money'),0)
    FROM public.restaurant_order_receipts r
    WHERE r.business_id=p_business_id AND r.recorded_by=(SELECT auth.uid())
      AND r.recorded_at >= p_day::timestamp AT TIME ZONE 'Africa/Bissau'
      AND r.recorded_at < (p_day+1)::timestamp AT TIME ZONE 'Africa/Bissau'
  ) AS totals(sales,cash,orange)
  LEFT JOIN public.restaurant_cashier_counts c
    ON c.business_id=p_business_id AND c.recorded_by=(SELECT auth.uid()) AND c.day=p_day;
$$;

CREATE FUNCTION public.save_restaurant_cashier_count(p_business_id uuid,p_day date,p_cash numeric,p_orange numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  expected record;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_restaurant_permission(p_business_id, 'orders'),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;
  IF p_day IS NULL OR p_day > (now() AT TIME ZONE 'Africa/Bissau')::date OR
    NOT coalesce(p_cash BETWEEN 0 AND 999999999 AND p_orange BETWEEN 0 AND 999999999 AND
      trunc(p_cash)=p_cash AND trunc(p_orange)=p_orange,false) THEN
    RAISE EXCEPTION 'Contagem inválida' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO STRICT expected FROM public.get_restaurant_cashier_day(p_business_id,p_day);
  INSERT INTO public.restaurant_cashier_counts(business_id,recorded_by,day,counted_cash,counted_orange,expected_cash,expected_orange,sale_count)
  VALUES (p_business_id,auth.uid(),p_day,p_cash,p_orange,expected.cash,expected.orange,expected.sale_count)
  ON CONFLICT (business_id,recorded_by,day) DO UPDATE SET counted_cash=excluded.counted_cash,
    counted_orange=excluded.counted_orange,expected_cash=excluded.expected_cash,expected_orange=excluded.expected_orange,
    sale_count=excluded.sale_count,updated_at=clock_timestamp();
END;
$$;
REVOKE ALL ON FUNCTION public.get_restaurant_cashier_day(uuid,date), public.save_restaurant_cashier_count(uuid,date,numeric,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_restaurant_cashier_day(uuid,date), public.save_restaurant_cashier_count(uuid,date,numeric,numeric) TO authenticated;

CREATE TABLE public.restaurant_receipt_orders (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  receipt_id uuid NOT NULL REFERENCES public.restaurant_order_receipts(order_id) ON DELETE RESTRICT
);
CREATE INDEX ON public.restaurant_receipt_orders(receipt_id);
ALTER TABLE public.restaurant_receipt_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_receipt_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.restaurant_receipt_orders TO authenticated;
CREATE POLICY "Order team reads receipt membership" ON public.restaurant_receipt_orders
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.restaurant_order_receipts AS r WHERE r.order_id = receipt_id)
  );

CREATE FUNCTION public.confirm_restaurant_checkout(
  p_order_id uuid, p_order_ids uuid[], p_expected_total numeric, p_method text, p_received numeric
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  o public.orders%ROWTYPE;
  member public.orders%ROWTYPE;
  actor uuid := auth.uid();
  members uuid[] := '{}';
  snapshots jsonb := '[]';
  bill_total numeric := 0;
  operator_name text;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND OR actor IS NULL OR NOT coalesce(public.has_restaurant_permission(o.business_id,'orders'),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;

  -- Manual creation, grouping, and table moves take the same lock before
  -- changing membership. Limit the lock to a single restaurant.
  PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_checkout:' || o.business_id,0));
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR o.source IS DISTINCT FROM 'manual' OR o.status <> 'pronto'
    OR o.consumption_option NOT IN ('comer_no_local','para_levar')
    OR (o.consumption_option = 'comer_no_local' AND o.table_number IS NULL) THEN
    RAISE EXCEPTION 'A conta não está pronta ou já foi fechada.';
  END IF;

  FOR member IN SELECT candidate.* FROM public.orders AS candidate
    WHERE candidate.business_id = o.business_id AND candidate.source = 'manual'
      AND candidate.consumption_option = o.consumption_option
      AND candidate.status IN ('novo','confirmado','em_preparacao','na_cozinha','pronto')
      AND (
        candidate.id = o.id
        OR (o.consumption_option = 'comer_no_local' AND candidate.table_number = o.table_number)
        OR (o.consumption_option = 'para_levar' AND candidate.restaurant_group_id = o.restaurant_group_id)
      )
    ORDER BY candidate.id FOR UPDATE
  LOOP
    IF member.status <> 'pronto' OR member.payment_status IS DISTINCT FROM 'pendente'
      OR member.payment_proof_url IS NOT NULL OR member.payment_method = 'online' THEN
      RAISE EXCEPTION 'Verifica se todos os pedidos estão prontos e por pagar.';
    END IF;
    members := array_append(members,member.id);
    snapshots := snapshots || jsonb_build_array(jsonb_build_object(
      'number',member.order_number,'items',member.items
    ));
    bill_total := bill_total + member.total;
  END LOOP;

  IF members IS DISTINCT FROM ARRAY(SELECT id FROM unnest(p_order_ids) AS ids(id) ORDER BY id)
    OR p_expected_total IS DISTINCT FROM bill_total THEN
    RAISE EXCEPTION 'A conta mudou. Revê os pedidos e o total.' USING ERRCODE = 'PT409';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('cash','orange_money')
    OR NOT coalesce(p_received BETWEEN bill_total AND 999999999 AND p_received = trunc(p_received),false)
    OR (p_method = 'orange_money' AND p_received <> bill_total) THEN
    RAISE EXCEPTION 'Montante recebido inválido.' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(nullif(u.raw_user_meta_data->>'full_name',''),nullif(u.phone,''),u.email::text)
    INTO operator_name FROM auth.users AS u WHERE u.id = actor;
  INSERT INTO public.restaurant_order_receipts(order_id,business_id,recorded_by,cashier_name,
      orders,table_number,method,total,received)
    VALUES (o.id,o.business_id,actor,operator_name,snapshots,o.table_number,p_method,bill_total,p_received);
  INSERT INTO public.restaurant_receipt_orders(order_id,receipt_id)
    SELECT id,o.id FROM unnest(members) AS ids(id);

  FOREACH p_order_id IN ARRAY members LOOP
    PERFORM public.update_order_status(p_order_id,'concluido','Pagamento confirmado no caixa',NULL);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_restaurant_checkout(uuid,uuid[],numeric,text,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_restaurant_checkout(uuid,uuid[],numeric,text,numeric) TO authenticated;

DO $migration$
DECLARE
  routine record;
  definition text;
  modified text;
BEGIN
  FOR routine IN SELECT * FROM (VALUES
    ('public.create_manual_order(uuid,jsonb,text,text,text,text,text,text,text,boolean,double precision,double precision,uuid,integer)',
     '  v_order_id := public.create_manual_order_internal(',
     $sql$  IF p_consumption_option IN ('comer_no_local','para_levar') THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_checkout:' || p_business_id,0));
    IF p_concluir THEN RAISE EXCEPTION 'Confirma o pagamento no caixa antes de concluir o pedido.'; END IF;
  END IF;
  v_order_id := public.create_manual_order_internal($sql$),
    ('public.move_manual_order_table(uuid,integer)', '  UPDATE public.orders AS o',
     $sql$  PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_checkout:' || (
    SELECT business_id FROM public.orders WHERE id = p_order_id),0));
  UPDATE public.orders AS o$sql$),
    ('public.group_restaurant_orders(uuid,uuid[])', '  -- Lock all requested orders in a stable order before validating their state.',
     $sql$  PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_checkout:' || (
    SELECT business_id FROM public.orders WHERE id = p_main_order_id),0));
  -- Lock all requested orders in a stable order before validating their state.$sql$)
  ) AS targets(signature,anchor,replacement) LOOP
    definition := pg_get_functiondef(routine.signature::regprocedure);
    modified := replace(definition,routine.anchor,routine.replacement);
    IF modified = definition THEN RAISE EXCEPTION 'Unexpected function definition %',routine.signature; END IF;
    EXECUTE modified;
  END LOOP;

  definition := pg_get_functiondef('public.update_order_status(uuid,text,text,integer)'::regprocedure);
  modified := replace(definition,'  FROM public.orders WHERE id = p_order_id;',
    '  FROM public.orders WHERE id = p_order_id FOR UPDATE;');
  IF modified = definition THEN RAISE EXCEPTION 'Order status lock anchor missing'; END IF;
  definition := modified;
  modified := replace(definition,$old$  IF NOT v_is_admin THEN
    v_allowed := CASE v_current_status$old$,$new$  IF p_new_status = 'concluido' AND v_consumption IN ('comer_no_local','para_levar')
    AND EXISTS (SELECT 1 FROM public.orders WHERE id = p_order_id AND source = 'manual')
    AND NOT EXISTS (SELECT 1 FROM public.restaurant_receipt_orders WHERE order_id = p_order_id) THEN
    RAISE EXCEPTION 'Confirma o pagamento no caixa antes de concluir o pedido.';
  END IF;
  IF NOT v_is_admin THEN
    v_allowed := CASE v_current_status$new$);
  IF modified = definition THEN RAISE EXCEPTION 'Payment guard anchor missing'; END IF;
  EXECUTE modified;
END
$migration$;

CREATE FUNCTION public.get_restaurant_checkout_receipt(p_order_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT to_jsonb(r) - 'business_id' - 'recorded_by'
  FROM public.restaurant_receipt_orders AS member
  JOIN public.restaurant_order_receipts AS r ON r.order_id = member.receipt_id
  WHERE member.order_id = p_order_id;
$$;

REVOKE ALL ON FUNCTION public.get_restaurant_checkout_receipt(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_restaurant_checkout_receipt(uuid) TO authenticated;
