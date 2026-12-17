-- Confirmation of a salary payment already performed outside iTudoo. No transfer.
CREATE TABLE itudoo_ai_pilot_private.payroll_payment_requests (
  request_id uuid PRIMARY KEY REFERENCES public.restaurant_payroll_payments(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  fingerprint bytea NOT NULL
);
ALTER TABLE itudoo_ai_pilot_private.payroll_payment_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE itudoo_ai_pilot_private.payroll_payment_requests FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.itudoo_ai_record_payroll_payment(
  p_business_id uuid, p_request_id uuid, p_employee_id uuid, p_month date,
  p_paid_on date, p_amount numeric, p_method text, p_expected_balance numeric,
  p_already_paid boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid := itudoo_ai_pilot_private.require_phase1_owner(p_business_id);
  day date := public.restaurant_business_day(now());
  employee public.restaurant_employees%ROWTYPE;
  due numeric;
  balance numeric;
  proof bytea;
  previous itudoo_ai_pilot_private.payroll_payment_requests%ROWTYPE;
BEGIN
  IF p_request_id IS NULL OR p_employee_id IS NULL OR p_already_paid IS DISTINCT FROM true OR
    NOT coalesce(p_month BETWEEN DATE '1900-01-01' AND date_trunc('month',day)::date
      AND extract(day FROM p_month)=1 AND p_paid_on BETWEEN p_month AND day
      AND p_expected_balance BETWEEN 1 AND 9999999999999 AND p_expected_balance=trunc(p_expected_balance)
      AND p_amount BETWEEN 1 AND p_expected_balance AND p_amount=trunc(p_amount)
      AND p_method IN ('cash','orange_money'),false)
  THEN RAISE EXCEPTION 'Confirma a data, o valor e o pagamento efetuado' USING ERRCODE='22023'; END IF;

  proof:=sha256(convert_to(jsonb_build_array(p_employee_id,p_month,p_paid_on,p_amount::numeric(13,0),p_method,p_expected_balance::numeric(13,0))::text,'UTF8'));
  PERFORM pg_advisory_xact_lock(hashtextextended('itudoo_ai_payroll_payment:'||p_request_id::text,0));
  SELECT * INTO previous FROM itudoo_ai_pilot_private.payroll_payment_requests WHERE request_id=p_request_id;
  IF FOUND THEN
    IF previous.business_id IS DISTINCT FROM p_business_id OR previous.fingerprint IS DISTINCT FROM proof THEN
      RAISE EXCEPTION 'Referência de pagamento já utilizada' USING ERRCODE='PT409';
    END IF;
    RETURN jsonb_build_object('status','recorded','id',p_request_id,'balance_after_recording',p_expected_balance-p_amount);
  END IF;

  IF p_month <> date_trunc('month',day)::date THEN
    RAISE EXCEPTION 'Só é permitido registar o mês atual' USING ERRCODE='22023';
  END IF;
  -- Same lock as the canonical payroll operation, including direct entries in the payroll panel.
  SELECT e.* INTO employee FROM public.restaurant_employees e
    WHERE e.id=p_employee_id AND e.business_id=p_business_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
  IF p_paid_on<employee.started_on THEN
    RAISE EXCEPTION 'A data do pagamento é anterior ao início do funcionário' USING ERRCODE='22023';
  END IF;
  SELECT coalesce((SELECT m.amount FROM public.restaurant_payroll_months m
     WHERE m.employee_id=employee.id AND m.month=p_month),
    CASE WHEN date_trunc('month',employee.started_on)::date=p_month THEN employee.first_month_salary ELSE employee.monthly_salary END)
    INTO due;
  SELECT due-coalesce(sum(p.amount),0) INTO balance FROM public.restaurant_payroll_payments p
    WHERE p.employee_id=employee.id AND p.month=p_month;
  IF balance IS DISTINCT FROM p_expected_balance THEN
    RAISE EXCEPTION 'O saldo mudou; volta a rever o pagamento' USING ERRCODE='PT409';
  END IF;
  IF EXISTS (SELECT 1 FROM public.restaurant_payroll_payments WHERE id=p_request_id) THEN
    RAISE EXCEPTION 'Referência de pagamento já utilizada' USING ERRCODE='PT409';
  END IF;

  PERFORM public.record_restaurant_payroll_payment(p_request_id,employee.id,p_month,due,p_paid_on,p_amount,p_method);
  INSERT INTO itudoo_ai_pilot_private.payroll_payment_requests(request_id,business_id,fingerprint)
    VALUES(p_request_id,p_business_id,proof);
  RETURN jsonb_build_object('status','recorded','id',p_request_id,'balance_after_recording',balance-p_amount);
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_record_payroll_payment(uuid,uuid,uuid,date,date,numeric,text,numeric,boolean)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_record_payroll_payment(uuid,uuid,uuid,date,date,numeric,text,numeric,boolean)
TO authenticated;
