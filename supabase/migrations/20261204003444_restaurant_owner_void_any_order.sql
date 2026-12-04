CREATE TABLE public.restaurant_order_voids (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  receipt_id uuid REFERENCES public.restaurant_order_receipts(order_id) ON DELETE RESTRICT,
  amount numeric NOT NULL CHECK (amount >= 0),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  prior_status text NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  refund_confirmed boolean NOT NULL
);
CREATE INDEX ON public.restaurant_order_voids(receipt_id) WHERE receipt_id IS NOT NULL;
ALTER TABLE public.restaurant_order_voids ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_order_voids FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.restaurant_order_voids TO authenticated;
CREATE POLICY "Order team reads own restaurant voids" ON public.restaurant_order_voids
  FOR SELECT TO authenticated USING (public.has_restaurant_permission(business_id,'orders'));

CREATE FUNCTION public.void_restaurant_order(p_order_id uuid,p_reason text,p_refund_confirmed boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  target public.orders%ROWTYPE;
  linked_receipt uuid;
  reason text := btrim(p_reason);
  needs_refund boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO target FROM public.orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND OR target.business_id IS NULL OR NOT coalesce(public.is_business_owner(target.business_id),false) THEN
    RAISE EXCEPTION 'Só o administrador do restaurante pode anular este pedido.' USING ERRCODE = '42501';
  END IF;
  IF target.status='cancelado' THEN RAISE EXCEPTION 'Este pedido já foi anulado.' USING ERRCODE = 'PT409'; END IF;
  IF reason IS NULL OR char_length(reason) NOT BETWEEN 1 AND 300 OR reason !~ '[^[:space:]]' THEN
    RAISE EXCEPTION 'Indica o motivo da anulação.';
  END IF;

  SELECT receipt_id INTO linked_receipt FROM public.restaurant_receipt_orders WHERE order_id=target.id;
  needs_refund := coalesce(target.total,0)>0 AND (linked_receipt IS NOT NULL
    OR target.payment_status='validado' OR target.status IN ('concluido','entregue'));
  IF needs_refund AND NOT coalesce(p_refund_confirmed,false) THEN
    RAISE EXCEPTION 'Confirma que a devolução ao cliente já foi feita.';
  END IF;

  INSERT INTO public.restaurant_order_voids (order_id,business_id,receipt_id,amount,reason,prior_status,recorded_by,refund_confirmed)
  VALUES (target.id,target.business_id,linked_receipt,coalesce(target.total,0),
    reason,target.status,auth.uid(),needs_refund);

  PERFORM public.update_order_status(target.id,'cancelado',
    'Anulado pelo administrador: ' || reason ||
    CASE WHEN needs_refund THEN ' · Devolução confirmada pelo administrador.' ELSE '' END,NULL);

  UPDATE public.deliveries
  SET status='cancelado',updated_at=now()
  WHERE order_id=target.id AND status NOT IN ('entregue','cancelado');
END;
$$;

REVOKE ALL ON FUNCTION public.void_restaurant_order(uuid,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.void_restaurant_order(uuid,text,boolean) TO authenticated;

CREATE FUNCTION public.restaurant_receipt_void_balance(p_receipt_id uuid)
RETURNS TABLE(void_amount numeric, void_count bigint)
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT coalesce(sum(v.amount),0),count(*)
  FROM public.restaurant_order_voids v WHERE v.receipt_id=p_receipt_id;
$$;
REVOKE ALL ON FUNCTION public.restaurant_receipt_void_balance(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restaurant_receipt_void_balance(uuid) TO authenticated,service_role;

DO $migration$
DECLARE
  definition text;
  modified text;
  edit record;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    ('public.update_order_status(uuid,text,text,integer)', 'IF NOT (p_new_status = ANY (v_allowed)) THEN',
     $sql$IF NOT (p_new_status = ANY (v_allowed))
       AND NOT (p_new_status = 'cancelado' AND v_is_owner AND EXISTS (
         SELECT 1 FROM public.restaurant_order_voids WHERE order_id=p_order_id AND recorded_by=auth.uid()
       )) THEN$sql$),
    ('public.update_order_status(uuid,text,text,integer)', 'IF NOT v_is_admin THEN' || chr(10) || '    v_allowed := CASE v_current_status',
     $sql$IF p_new_status='cancelado' AND v_business_id IS NOT NULL
    AND (EXISTS (SELECT 1 FROM public.restaurant_receipt_orders WHERE order_id=p_order_id)
      OR EXISTS (SELECT 1 FROM public.orders WHERE id=p_order_id AND payment_status='validado'))
    AND NOT EXISTS (SELECT 1 FROM public.restaurant_order_voids WHERE order_id=p_order_id) THEN
    RAISE EXCEPTION 'Regista a anulação com devolução pelo painel do restaurante.';
  END IF;

  IF NOT v_is_admin THEN
    v_allowed := CASE v_current_status$sql$),
    ('public.tg_stock_devolve_no_cancelamento()', 'AND OLD.status IS DISTINCT FROM ''cancelado'' THEN',
     'AND OLD.status IS DISTINCT FROM ''cancelado''
      AND OLD.status NOT IN (''pedido_recolhido'',''a_caminho'',''saiu_para_entrega'',''entregue'',''concluido'') THEN'),
    ('public.restaurant_recorded_sales(uuid)', 'SELECT r.recorded_at, r.total, jsonb_array_length(r.orders)::bigint
  FROM public.restaurant_order_receipts r CROSS JOIN start',
     'SELECT r.recorded_at, r.total - v.void_amount, jsonb_array_length(r.orders)::bigint - v.void_count
  FROM public.restaurant_order_receipts r CROSS JOIN start
  CROSS JOIN LATERAL public.restaurant_receipt_void_balance(r.order_id) v'),
    ('public.get_restaurant_cashier_day(uuid,date)', 'FROM public.restaurant_order_receipts r',
     'FROM public.restaurant_order_receipts r
    CROSS JOIN LATERAL public.restaurant_receipt_void_balance(r.order_id) v'),
    ('public.get_restaurant_cashier_day(uuid,date)', 'SELECT count(*), coalesce(sum(r.total) FILTER (WHERE r.method=''cash''),0),',
     'SELECT count(*) FILTER (WHERE jsonb_array_length(r.orders)>v.void_count), coalesce(sum(r.total-v.void_amount) FILTER (WHERE r.method=''cash''),0),'),
    ('public.get_restaurant_cashier_day(uuid,date)', 'sum(r.total) FILTER (WHERE r.method=''orange_money'')',
     'sum(r.total-v.void_amount) FILTER (WHERE r.method=''orange_money'')'),
    ('public.get_restaurant_cashier_receipts(uuid,date)', 'FROM public.restaurant_order_receipts r',
     'FROM public.restaurant_order_receipts r CROSS JOIN LATERAL public.restaurant_receipt_void_balance(r.order_id) v'),
    ('public.get_restaurant_cashier_receipts(uuid,date)', 'to_jsonb(r)-''recorded_by''-''business_id''-''request_id''',
     '(to_jsonb(r)-''recorded_by''-''business_id''-''request_id'') || jsonb_build_object(''void_amount'',v.void_amount,''void_count'',v.void_count)'),
    ('public.get_restaurant_checkout_receipt(uuid)', 'WHERE member.order_id = p_order_id;',
     'CROSS JOIN LATERAL public.restaurant_receipt_void_balance(r.order_id) v WHERE member.order_id = p_order_id;'),
    ('public.get_restaurant_checkout_receipt(uuid)', 'to_jsonb(r) - ''business_id'' - ''recorded_by''',
     '(to_jsonb(r) - ''business_id'' - ''recorded_by'') || jsonb_build_object(''void_amount'',v.void_amount,''void_count'',v.void_count)'),
    ('public.get_restaurant_sales_shift(uuid)', 'AND o.created_at>=s.starts_at AND o.created_at<s.ends_at',
     'AND o.created_at>=s.starts_at AND o.created_at<s.ends_at
      AND NOT EXISTS (SELECT 1 FROM public.restaurant_order_voids v WHERE v.order_id=o.id)')
  ) AS changes(signature, anchor, replacement) LOOP
    definition := pg_get_functiondef(edit.signature::regprocedure);
    modified := replace(definition,edit.anchor,edit.replacement);
    IF modified=definition THEN RAISE EXCEPTION 'Order cancellation anchor missing in %',edit.signature; END IF;
    EXECUTE modified;
  END LOOP;
END;
$migration$;
