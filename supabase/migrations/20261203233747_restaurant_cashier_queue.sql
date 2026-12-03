ALTER TABLE public.restaurant_order_receipts
  ADD COLUMN request_id uuid UNIQUE,
  ADD COLUMN payment_reference text CHECK (char_length(payment_reference) <= 120),
  ADD COLUMN receipt_number integer;

CREATE INDEX restaurant_order_queue_idx ON public.orders (business_id, created_at)
  WHERE source = 'manual' AND status = 'pronto';

CREATE FUNCTION public.get_restaurant_cashier_queue(p_business_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_restaurant_permission(p_business_id,'orders'),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',o.id,'order_number',o.order_number,'restaurant_group_id',o.restaurant_group_id,
      'table_number',o.table_number,'consumption_option',o.consumption_option,
      'created_at',o.created_at,'customer_name',o.customer_name,'items',o.items,'total',o.total,
      'employee', coalesce(nullif(u.raw_user_meta_data->>'full_name',''),nullif(u.phone,''),u.email::text)
    ) ORDER BY o.created_at,o.id),'[]'::jsonb)
    FROM public.orders o
    LEFT JOIN LATERAL (
      SELECT h.created_by FROM public.order_status_history h WHERE h.order_id=o.id
      ORDER BY h.created_at,h.id LIMIT 1
    ) AS creator ON true
    LEFT JOIN auth.users u ON u.id=creator.created_by
    WHERE o.business_id=p_business_id AND o.source='manual' AND o.status='pronto'
      AND o.consumption_option IN ('comer_no_local','para_levar')
      AND o.payment_status='pendente' AND o.payment_method IS DISTINCT FROM 'online'
      AND o.payment_proof_url IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.restaurant_receipt_orders m WHERE m.order_id=o.id)
  );
END;
$$;

CREATE FUNCTION public.charge_restaurant_cashier_orders(
  p_business_id uuid,p_request_id uuid,p_order_ids uuid[],p_expected_total numeric,
  p_method text,p_received numeric,p_reference text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  receipt public.restaurant_order_receipts%ROWTYPE;
  member public.orders%ROWTYPE;
  anchor public.orders%ROWTYPE;
  members uuid[] := '{}';
  requested uuid[] := ARRAY(SELECT id FROM unnest(p_order_ids) AS ids(id) ORDER BY id);
  snapshots jsonb := '[]';
  bill_total numeric := 0;
  operator_name text;
  reference text := nullif(btrim(p_reference),'');
  order_id_to_close uuid;
BEGIN
  IF actor IS NULL OR NOT coalesce(public.has_restaurant_permission(p_business_id,'orders'),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR cardinality(requested)=0 OR p_method IS NULL
    OR p_method NOT IN ('cash','orange_money') OR length(reference)>120
    OR (p_method='cash' AND reference IS NOT NULL) THEN
    RAISE EXCEPTION 'Dados de pagamento inválidos.' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_checkout:' || p_business_id,0));
  SELECT * INTO receipt FROM public.restaurant_order_receipts r
    WHERE r.request_id=p_request_id AND r.business_id=p_business_id AND r.recorded_by=actor;
  IF FOUND THEN
    IF requested IS DISTINCT FROM ARRAY(SELECT m.order_id FROM public.restaurant_receipt_orders m
      WHERE m.receipt_id=receipt.order_id ORDER BY m.order_id)
      OR receipt.total IS DISTINCT FROM p_expected_total OR receipt.method IS DISTINCT FROM p_method
      OR receipt.received IS DISTINCT FROM p_received OR receipt.payment_reference IS DISTINCT FROM reference THEN
      RAISE EXCEPTION 'A cobrança mudou. Revê os valores.' USING ERRCODE = 'PT409';
    END IF;
    RETURN to_jsonb(receipt)-'recorded_by'-'business_id'-'request_id';
  END IF;

  FOR member IN SELECT * FROM public.orders o
    WHERE o.business_id=p_business_id AND o.id=ANY(requested) ORDER BY o.id FOR UPDATE
  LOOP
    IF member.source IS DISTINCT FROM 'manual' OR member.status IS DISTINCT FROM 'pronto'
      OR member.consumption_option NOT IN ('comer_no_local','para_levar')
      OR member.payment_status IS DISTINCT FROM 'pendente' OR member.payment_method='online'
      OR member.payment_proof_url IS NOT NULL
      OR EXISTS (SELECT 1 FROM public.restaurant_receipt_orders m WHERE m.order_id=member.id) THEN
      RAISE EXCEPTION 'Um dos pedidos já foi alterado ou cobrado.' USING ERRCODE = 'PT409';
    END IF;
    IF anchor.id IS NULL THEN
      anchor := member;
    ELSIF anchor.restaurant_group_id IS NULL OR member.restaurant_group_id IS DISTINCT FROM anchor.restaurant_group_id
      OR member.table_number IS DISTINCT FROM anchor.table_number
      OR member.consumption_option IS DISTINCT FROM anchor.consumption_option THEN
      RAISE EXCEPTION 'Os pedidos selecionados têm de pertencer à mesma conta.' USING ERRCODE = 'PT409';
    END IF;
    members := array_append(members,member.id);
    bill_total := bill_total + member.total;
    snapshots := snapshots || jsonb_build_array(jsonb_build_object('number',member.order_number,'items',member.items));
  END LOOP;

  IF members IS DISTINCT FROM requested OR bill_total IS DISTINCT FROM p_expected_total THEN
    RAISE EXCEPTION 'A conta mudou. Revê os pedidos e o total.' USING ERRCODE = 'PT409';
  END IF;
  IF NOT coalesce(p_received BETWEEN bill_total AND 999999999 AND p_received=trunc(p_received),false)
    OR (p_method='orange_money' AND p_received<>bill_total) THEN
    RAISE EXCEPTION 'Montante recebido inválido.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(nullif(u.raw_user_meta_data->>'full_name',''),nullif(u.phone,''),u.email::text)
    INTO operator_name FROM auth.users u WHERE u.id=actor;
  INSERT INTO public.restaurant_order_receipts(order_id,business_id,recorded_by,cashier_name,
    orders,table_number,method,total,received,request_id,payment_reference,receipt_number)
    VALUES(anchor.id,p_business_id,actor,operator_name,snapshots,anchor.table_number,p_method,
      bill_total,p_received,p_request_id,reference,anchor.order_number)
    RETURNING * INTO receipt;
  INSERT INTO public.restaurant_receipt_orders(order_id,receipt_id)
    SELECT id,anchor.id FROM unnest(members) AS ids(id);
  FOREACH order_id_to_close IN ARRAY members LOOP
    PERFORM public.update_order_status(order_id_to_close,'concluido','Pagamento confirmado no caixa',NULL);
  END LOOP;
  RETURN to_jsonb(receipt)-'recorded_by'-'business_id'-'request_id';
END;
$$;

CREATE FUNCTION public.get_restaurant_cashier_receipts(p_business_id uuid,p_day date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(r)-'recorded_by'-'business_id'-'request_id'
    ORDER BY r.recorded_at DESC),'[]'::jsonb)
  FROM public.restaurant_order_receipts r
  WHERE r.business_id=p_business_id AND r.recorded_by=(SELECT auth.uid())
    AND r.recorded_at >= p_day::timestamp AT TIME ZONE 'Africa/Bissau'
    AND r.recorded_at < (p_day+1)::timestamp AT TIME ZONE 'Africa/Bissau';
$$;

REVOKE ALL ON FUNCTION public.get_restaurant_cashier_queue(uuid),
  public.get_restaurant_cashier_receipts(uuid,date),
  public.charge_restaurant_cashier_orders(uuid,uuid,uuid[],numeric,text,numeric,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_restaurant_cashier_queue(uuid),
  public.get_restaurant_cashier_receipts(uuid,date),
  public.charge_restaurant_cashier_orders(uuid,uuid,uuid[],numeric,text,numeric,text)
  TO authenticated;
