-- Preserve the original order and its stock movements. Canonical credit and cash entries
-- are created together; a failed payment never leaves a closed order with a wrong debt.
CREATE TABLE public.restaurant_order_credit_settlements (
  credit_id uuid PRIMARY KEY REFERENCES public.restaurant_customer_credit(id),
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id),
  initial_payment numeric NOT NULL CHECK (initial_payment >= 0 AND trunc(initial_payment)=initial_payment),
  initial_method text CHECK (initial_method IN ('cash','orange_money')),
  credit_lines jsonb,
  CHECK ((initial_payment=0) = (initial_method IS NULL))
);
ALTER TABLE public.restaurant_order_credit_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_order_credit_settlements FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.settle_restaurant_order_with_credit(
  p_id uuid, p_business_id uuid, p_order_id uuid, p_expected_updated_at timestamptz,
  p_total numeric, p_received numeric, p_method text, p_name text, p_phone text,
  p_due date DEFAULT NULL, p_credit_lines jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid:=auth.uid();
  current_order public.orders%ROWTYPE; prior public.restaurant_order_credit_settlements%ROWTYPE;
  credit public.restaurant_customer_credit%ROWTYPE;
  selection jsonb; row_item jsonb; i int; units int; picked numeric:=0;
  seen int[]:='{}'; credit_lines jsonb:=coalesce(p_credit_lines,'null'::jsonb);
  method text:=nullif(p_method,'');
  phone text:=regexp_replace(btrim(p_phone), '[[:space:]()-]', '', 'g');
BEGIN
  IF actor IS NULL OR NOT coalesce(public.has_restaurant_permission(p_business_id,'orders'),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
  END IF;
  IF p_id IS NULL OR p_order_id IS NULL OR p_expected_updated_at IS NULL
     OR NOT coalesce(p_total BETWEEN 1 AND 999999999 AND trunc(p_total)=p_total
        AND p_received BETWEEN 0 AND p_total-1 AND trunc(p_received)=p_received,false)
     OR (p_received=0 AND method IS NOT NULL) OR (p_received>0 AND NOT coalesce(method IN ('cash','orange_money'),false)) THEN
    RAISE EXCEPTION 'Reveja o valor recebido e o saldo a crédito.' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('restaurant_checkout:'||p_business_id,0));
  SELECT s.* INTO prior FROM public.restaurant_order_credit_settlements s
  JOIN public.restaurant_customer_credit c ON c.id=s.credit_id
  WHERE s.credit_id=p_id AND c.business_id=p_business_id AND c.recorded_by=actor;
  IF FOUND THEN
    SELECT * INTO STRICT credit FROM public.restaurant_customer_credit c WHERE c.id=p_id;
    IF ROW(prior.order_id,prior.initial_payment,prior.initial_method,prior.credit_lines,credit.total,credit.customer_name,credit.customer_phone,credit.due_on)
       IS DISTINCT FROM ROW(p_order_id,p_received,method,credit_lines,p_total,btrim(p_name),phone,p_due)
    THEN RAISE EXCEPTION 'A liquidação mudou.' USING ERRCODE='PT409'; END IF;
    RETURN jsonb_build_object('credit_id',p_id,'received',p_received,'balance',credit.total-credit.paid_amount);
  END IF;
  IF EXISTS (SELECT 1 FROM public.restaurant_customer_credit c WHERE c.id=p_id) THEN
    RAISE EXCEPTION 'Identificador de liquidação já utilizado.' USING ERRCODE='PT409';
  END IF;
  SELECT * INTO current_order FROM public.orders
  WHERE id=p_order_id AND business_id=p_business_id FOR UPDATE;
  IF NOT FOUND OR current_order.updated_at IS DISTINCT FROM p_expected_updated_at
     OR current_order.total IS DISTINCT FROM p_total OR current_order.payment_status IS DISTINCT FROM 'pendente'
     OR current_order.status NOT IN ('novo','confirmado','em_preparacao','na_cozinha','pronto') THEN
    RAISE EXCEPTION 'O pedido mudou. Volte a abrir e confira os artigos.' USING ERRCODE='PT409';
  END IF;
  IF credit_lines<>'null'::jsonb THEN
    IF jsonb_typeof(credit_lines) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Seleção inválida.' USING ERRCODE='22023';
    END IF;
    IF jsonb_array_length(credit_lines) NOT BETWEEN 1 AND 100 OR jsonb_typeof(current_order.items) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Seleção inválida.' USING ERRCODE='22023';
    END IF;
    FOR selection IN SELECT value FROM jsonb_array_elements(credit_lines)
    LOOP
      IF jsonb_typeof(selection) IS DISTINCT FROM 'object'
         OR NOT coalesce((selection->>'item_index') ~ '^[0-9]{1,6}$' AND (selection->>'quantity') ~ '^[1-9][0-9]{0,5}$',false) THEN
        RAISE EXCEPTION 'Quantidade ou artigo inválido.' USING ERRCODE='22023';
      END IF;
      i:=(selection->>'item_index')::int; units:=(selection->>'quantity')::int;
      row_item:=current_order.items->i;
      IF i=ANY(seen) OR NOT coalesce(jsonb_typeof(row_item->'price')='number'
         AND jsonb_typeof(row_item->'qty')='number' AND (row_item->>'price')::numeric>0
         AND (row_item->>'qty')::numeric>=units AND row_item->>'complimentary' IS DISTINCT FROM 'true',false) THEN
        RAISE EXCEPTION 'Oferta, artigo repetido ou quantidade inválida.' USING ERRCODE='22023';
      END IF;
      seen:=array_append(seen,i);
      picked:=picked+units*(row_item->>'price')::numeric;
    END LOOP;
    IF picked IS DISTINCT FROM p_total-p_received THEN
      RAISE EXCEPTION 'O valor dos artigos a crédito não corresponde ao saldo.' USING ERRCODE='PT409';
    END IF;
  END IF;
  PERFORM public.record_restaurant_customer_credit(p_id,p_business_id,ARRAY[p_order_id],p_total,p_name,p_phone,p_due);
  -- Do not reuse a request identifier from a legacy credit.
  IF NOT EXISTS (SELECT 1 FROM public.restaurant_customer_credit_orders l WHERE l.order_id=p_order_id AND l.credit_id=p_id)
    OR NOT EXISTS (SELECT 1 FROM public.restaurant_customer_credit c WHERE c.id=p_id AND c.business_id=p_business_id
       AND c.total=p_total AND c.paid_amount=0 AND c.recorded_by=actor) THEN
    RAISE EXCEPTION 'O pedido já foi registado.' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.restaurant_order_credit_settlements(credit_id,order_id,initial_payment,initial_method,credit_lines)
  VALUES(p_id,p_order_id,p_received,method,credit_lines);
  IF p_received>0 THEN
    PERFORM public.pay_restaurant_customer_credit(p_id,p_id,p_received,method);
  END IF;
  RETURN jsonb_build_object('credit_id',p_id,'received',p_received,'balance',p_total-p_received);
END;
$$;
REVOKE ALL ON FUNCTION public.settle_restaurant_order_with_credit(uuid,uuid,uuid,timestamptz,numeric,numeric,text,text,text,date,jsonb)
 FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.settle_restaurant_order_with_credit(uuid,uuid,uuid,timestamptz,numeric,numeric,text,text,text,date,jsonb)
 TO authenticated;

-- The ordinary order void path does not reconcile both a debt and its
-- cash payments. Never let that path silently cancel one of these sales.
CREATE FUNCTION public.guard_restaurant_credit_settlement_cancellation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status='cancelado' AND OLD.status IS DISTINCT FROM NEW.status
    AND EXISTS(SELECT 1 FROM public.restaurant_order_credit_settlements s WHERE s.order_id=OLD.id) THEN
   RAISE EXCEPTION 'Este pedido tem crédito registado. Não pode ser anulado pelo fluxo normal.' USING ERRCODE='PT409';
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_restaurant_credit_settlement_cancellation() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_restaurant_credit_settlement_cancellation BEFORE UPDATE OF status ON public.orders
 FOR EACH ROW EXECUTE FUNCTION public.guard_restaurant_credit_settlement_cancellation();
