-- Record one confirmed payment that has already been made. No transfer or automatic allocation.
CREATE TABLE itudoo_ai_pilot_private.supplier_payment_requests (
  request_id uuid PRIMARY KEY REFERENCES public.restaurant_supplier_payments(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL,
  purchase_id uuid NOT NULL,
  amount numeric(15,0) NOT NULL,
  method text NOT NULL,
  balance_before numeric(15,0) NOT NULL,
  CHECK (amount > 0 AND amount <= balance_before),
  CHECK (method IN ('cash','orange_money'))
);
ALTER TABLE itudoo_ai_pilot_private.supplier_payment_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE itudoo_ai_pilot_private.supplier_payment_requests FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.itudoo_ai_record_supplier_payment(
  p_business_id uuid, p_supplier_id uuid, p_purchase_id uuid, p_request_id uuid,
  p_amount numeric, p_method text, p_expected_balance numeric, p_already_paid boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  purchase public.restaurant_purchases%ROWTYPE;
  prior itudoo_ai_pilot_private.supplier_payment_requests%ROWTYPE;
BEGIN
  IF actor IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false)
    OR NOT EXISTS (SELECT 1 FROM itudoo_ai_pilot_private.owners o
       WHERE o.business_id=p_business_id AND o.owner_id=actor AND o.enabled AND o.phase1_enabled FOR SHARE)
  THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;

  IF p_supplier_id IS NULL OR p_purchase_id IS NULL OR p_request_id IS NULL
    OR p_already_paid IS DISTINCT FROM true
    OR NOT coalesce(p_method IN ('cash','orange_money')
       AND p_expected_balance BETWEEN 1 AND 999999999999999 AND p_expected_balance=trunc(p_expected_balance)
       AND p_amount BETWEEN 1 AND p_expected_balance AND p_amount=trunc(p_amount),false)
  THEN
    RAISE EXCEPTION 'Confirma o pagamento efetuado, a compra e o valor' USING ERRCODE='22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('itudoo_ai_supplier_payment:'||p_request_id,0));
  SELECT q.* INTO prior FROM itudoo_ai_pilot_private.supplier_payment_requests q WHERE q.request_id=p_request_id;
  IF FOUND THEN
    IF (prior.business_id,prior.supplier_id,prior.purchase_id,prior.amount,prior.method,prior.balance_before)
       IS DISTINCT FROM (p_business_id,p_supplier_id,p_purchase_id,p_amount,p_method,p_expected_balance) THEN
      RAISE EXCEPTION 'Referência de pagamento já utilizada' USING ERRCODE='PT409';
    END IF;
  ELSE
    SELECT q.* INTO purchase FROM public.restaurant_purchases q
    WHERE q.id=p_purchase_id AND q.business_id=p_business_id AND q.supplier_id=p_supplier_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
    IF purchase.total-purchase.paid_amount IS DISTINCT FROM p_expected_balance THEN
      RAISE EXCEPTION 'O saldo da compra mudou; volta a rever o pagamento' USING ERRCODE='PT409';
    END IF;
    IF EXISTS (SELECT 1 FROM public.restaurant_supplier_payments q WHERE q.id=p_request_id) THEN
      RAISE EXCEPTION 'Referência de pagamento já utilizada' USING ERRCODE='PT409';
    END IF;
    PERFORM public.pay_restaurant_supplier(p_request_id,p_purchase_id,p_amount,p_method);
    INSERT INTO itudoo_ai_pilot_private.supplier_payment_requests(
      request_id,business_id,supplier_id,purchase_id,amount,method,balance_before)
    VALUES(p_request_id,p_business_id,p_supplier_id,p_purchase_id,p_amount,p_method,p_expected_balance);
  END IF;
  RETURN jsonb_build_object('status','recorded','id',p_request_id,
    'balance_after_recording',p_expected_balance-p_amount);
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_record_supplier_payment(uuid,uuid,uuid,uuid,numeric,text,numeric,boolean)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_record_supplier_payment(uuid,uuid,uuid,uuid,numeric,text,numeric,boolean)
TO authenticated;

-- Current scoped balances for the user review. These are never sent back to the model.
CREATE FUNCTION public.itudoo_ai_supplier_payment_choices(p_business_id uuid,p_supplier_name text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  visible jsonb;
BEGIN
  IF actor IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false)
    OR NOT EXISTS (SELECT 1 FROM itudoo_ai_pilot_private.owners o
       WHERE o.business_id=p_business_id AND o.owner_id=actor AND o.enabled AND o.phase1_enabled)
  THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
  IF NOT coalesce(char_length(btrim(p_supplier_name)) BETWEEN 1 AND 120,false) THEN
    RAISE EXCEPTION 'Fornecedor inválido' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'supplierId',p.supplier_id,
    'supplierName',p.name,'purchasedOn',p.purchased_on,'balance',p.balance)
    ORDER BY p.purchased_on DESC,p.id),'[]'::jsonb) INTO visible
  FROM (
    SELECT q.id,q.supplier_id,s.name,q.purchased_on,q.total-q.paid_amount AS balance
    FROM public.restaurant_suppliers s
    JOIN public.restaurant_purchases q ON q.business_id=s.business_id AND q.supplier_id=s.id
    WHERE s.business_id=p_business_id
      AND lower(btrim(s.name))=lower(btrim(p_supplier_name))
      AND q.paid_amount<q.total
    ORDER BY q.purchased_on DESC,q.id LIMIT 30
  ) p;
  RETURN visible;
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_supplier_payment_choices(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_supplier_payment_choices(uuid,text) TO authenticated;
