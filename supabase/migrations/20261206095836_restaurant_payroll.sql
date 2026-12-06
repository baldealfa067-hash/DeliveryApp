CREATE TABLE public.restaurant_employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.profiles(id),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  started_on date NOT NULL CHECK (started_on BETWEEN DATE '1900-01-01' AND DATE '9998-12-31'),
  monthly_salary numeric(13,0) NOT NULL CHECK (monthly_salary > 0),
  first_month_salary numeric(13,0) NOT NULL CHECK (first_month_salary >= 0)
);

CREATE TABLE public.restaurant_payroll_months (
  employee_id uuid NOT NULL REFERENCES public.restaurant_employees(id),
  month date NOT NULL CHECK (month BETWEEN DATE '1900-01-01' AND DATE '9998-12-01' AND extract(day FROM month) = 1),
  amount numeric(13,0) NOT NULL CHECK (amount >= 0),
  PRIMARY KEY(employee_id,month)
);

CREATE TABLE public.restaurant_payroll_payments (
  id uuid PRIMARY KEY,
  employee_id uuid NOT NULL,
  month date NOT NULL,
  paid_on date NOT NULL,
  amount numeric(13,0) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash','orange_money')),
  recorded_by uuid NOT NULL DEFAULT auth.uid(),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(employee_id,month) REFERENCES public.restaurant_payroll_months(employee_id,month)
);

CREATE INDEX restaurant_payroll_payments_employee_month ON public.restaurant_payroll_payments(employee_id,month);
CREATE INDEX restaurant_employees_business ON public.restaurant_employees(business_id,name);
ALTER TABLE public.restaurant_employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_payroll_months ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_payroll_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_employees,public.restaurant_payroll_months,public.restaurant_payroll_payments FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.restaurant_employees,public.restaurant_payroll_months,public.restaurant_payroll_payments TO authenticated;
GRANT INSERT (business_id,name,started_on,monthly_salary,first_month_salary) ON public.restaurant_employees TO authenticated;
CREATE POLICY payroll_owner_read_employee ON public.restaurant_employees FOR SELECT TO authenticated
  USING (public.is_business_owner(business_id));
CREATE POLICY payroll_owner_create_employee ON public.restaurant_employees FOR INSERT TO authenticated
  WITH CHECK (public.is_business_owner(business_id));
CREATE POLICY payroll_owner_read_months ON public.restaurant_payroll_months FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.restaurant_employees e WHERE e.id=employee_id AND public.is_business_owner(e.business_id)));
CREATE POLICY payroll_owner_read_payments ON public.restaurant_payroll_payments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.restaurant_employees e WHERE e.id=employee_id AND public.is_business_owner(e.business_id)));

CREATE FUNCTION public.record_restaurant_payroll_payment(
  p_id uuid, p_employee_id uuid, p_month date, p_month_amount numeric,
  p_paid_on date, p_amount numeric, p_method text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  employee public.restaurant_employees%ROWTYPE;
  payment public.restaurant_payroll_payments%ROWTYPE;
  balance numeric;
BEGIN
  SELECT * INTO employee FROM public.restaurant_employees WHERE id=p_employee_id;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(employee.business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF p_id IS NULL OR NOT coalesce(p_month BETWEEN DATE '1900-01-01' AND DATE '9998-12-01' AND extract(day FROM p_month)=1,false)
    OR p_month<date_trunc('month',employee.started_on)::date
    OR NOT coalesce(p_paid_on BETWEEN DATE '1900-01-01' AND public.restaurant_business_day(now()),false)
    OR NOT coalesce(p_method IN ('cash','orange_money'),false)
    OR NOT coalesce(p_month_amount>=0 AND p_month_amount<1e13 AND trunc(p_month_amount)=p_month_amount,false)
    OR NOT coalesce(p_amount>0 AND p_amount<1e13 AND trunc(p_amount)=p_amount,false) THEN
    RAISE EXCEPTION 'Dados do pagamento inválidos' USING ERRCODE='22023';
  END IF;

  -- Serialize payments for this employee, including the first payment of a month.
  PERFORM 1 FROM public.restaurant_employees WHERE id=employee.id FOR UPDATE;
  SELECT * INTO payment FROM public.restaurant_payroll_payments WHERE id=p_id;
  IF FOUND THEN
    IF ROW(payment.employee_id,payment.month,payment.paid_on,payment.amount,payment.method)
       IS DISTINCT FROM ROW(employee.id,p_month,p_paid_on,p_amount,p_method) THEN
      RAISE EXCEPTION 'Referência de pagamento já utilizada' USING ERRCODE='PT409';
    END IF;
    RETURN;
  END IF;

  INSERT INTO public.restaurant_payroll_months(employee_id,month,amount)
  VALUES(employee.id,p_month,p_month_amount) ON CONFLICT (employee_id,month) DO NOTHING;
  SELECT m.amount-coalesce(sum(p.amount),0) INTO balance
  FROM public.restaurant_payroll_months m
  LEFT JOIN public.restaurant_payroll_payments p USING(employee_id,month)
  WHERE m.employee_id=employee.id AND m.month=p_month
  GROUP BY m.amount
  HAVING m.amount=p_month_amount;
  IF NOT FOUND OR balance<p_amount THEN
    RAISE EXCEPTION 'O valor a pagar mudou. Atualiza a ficha do funcionário.' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.restaurant_payroll_payments(id,employee_id,month,paid_on,amount,method)
  VALUES(p_id,employee.id,p_month,p_paid_on,p_amount,p_method);
END;
$$;
REVOKE ALL ON FUNCTION public.record_restaurant_payroll_payment(uuid,uuid,date,numeric,date,numeric,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_restaurant_payroll_payment(uuid,uuid,date,numeric,date,numeric,text) TO authenticated;

-- Payroll is reported on its payment date. Unpaid balances remain in the employee history.
CREATE OR REPLACE FUNCTION public.get_restaurant_finance_period(p_business_id uuid,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF p_to IS NULL OR p_to>public.restaurant_business_day(now()) OR p_from>p_to THEN
    RAISE EXCEPTION 'Data inválida' USING ERRCODE='22023';
  END IF;
  RETURN (
    WITH bounds AS (
      SELECT coalesce(public.restaurant_business_day_start(p_from),'-infinity'::timestamptz) AS start_at, public.restaurant_business_day_start(p_to+1) AS end_at,
        coalesce((SELECT started_at FROM public.restaurant_operation_start WHERE business_id=p_business_id), '-infinity'::timestamptz) AS sales_start
    ), sales AS (
      SELECT coalesce(sum(s.amount),0) AS revenue,coalesce(sum(s.order_count),0) AS order_count
      FROM public.restaurant_recorded_sales(p_business_id) s CROSS JOIN bounds b
      WHERE s.sold_at >= b.start_at AND s.sold_at < b.end_at
    ), costs AS (
      SELECT coalesce(sum(c.total_cost),0) AS known_cost,count(c.total_cost) AS complete_count
      FROM public.restaurant_order_costs c JOIN public.orders o ON o.id=c.order_id CROSS JOIN bounds b
      WHERE c.business_id=p_business_id AND c.recorded_at >= greatest(b.start_at,b.sales_start) AND c.recorded_at < b.end_at
        AND o.status IN ('concluido','entregue')
    ), marginal AS (
      SELECT line.value->>'name' AS name, line.value->>'menu_item_id' AS menu_item,
        sum((line.value->>'revenue')::numeric) AS revenue,
        CASE WHEN bool_and(line.value->>'cost' IS NOT NULL) THEN sum((line.value->>'cost')::numeric) END AS cost
      FROM public.restaurant_order_costs c JOIN public.orders o ON o.id=c.order_id CROSS JOIN bounds b
      CROSS JOIN LATERAL jsonb_array_elements(c.lines) AS line(value)
      WHERE c.business_id=p_business_id AND c.recorded_at >= greatest(b.start_at,b.sales_start) AND c.recorded_at < b.end_at
        AND o.status IN ('concluido','entregue')
      GROUP BY 1,2
    ), expenses AS (
      SELECT coalesce(sum(amount) FILTER (WHERE kind='operational'),0) AS operating,
        coalesce(sum(amount) FILTER (WHERE kind='personal'),0) AS personal,
        coalesce(sum(amount) FILTER (WHERE kind='withdrawal'),0) AS withdrawals
      FROM public.restaurant_expenses WHERE business_id=p_business_id AND (p_from IS NULL OR spent_on>=p_from) AND spent_on<=p_to
    ), payroll AS (
      SELECT coalesce(sum(p.amount),0) AS paid
      FROM public.restaurant_payroll_payments p
      JOIN public.restaurant_employees e ON e.id=p.employee_id
      WHERE e.business_id=p_business_id AND (p_from IS NULL OR p.paid_on>=p_from) AND p.paid_on<=p_to
    ), purchases AS (
      SELECT coalesce(sum(total),0) AS total,coalesce(sum(consumable_total),0) AS consumables
      FROM public.restaurant_purchases WHERE business_id=p_business_id AND (p_from IS NULL OR purchased_on>=p_from) AND purchased_on<=p_to
    ), fees AS (
      SELECT coalesce(sum(l.amount),0) AS total
      FROM public.ledger_entries l CROSS JOIN bounds b
      WHERE l.business_id=p_business_id AND l.entry_type='comissao_restaurante'
        AND l.created_at >= greatest(b.start_at,b.sales_start) AND l.created_at < b.end_at
    ), receipts AS (
      SELECT coalesce(sum(r.total-v.void_amount),0) AS received
      FROM public.restaurant_order_receipts r CROSS JOIN bounds b
      CROSS JOIN LATERAL public.restaurant_receipt_void_balance(r.order_id) v
      WHERE r.business_id=p_business_id AND r.recorded_at >= greatest(b.start_at,b.sales_start)
        AND r.recorded_at < b.end_at
    ), credit_payments AS (
      SELECT coalesce(sum(p.amount),0) AS received
      FROM public.restaurant_customer_credit_payments p CROSS JOIN bounds b
      WHERE p.business_id=p_business_id AND p.recorded_at >= greatest(b.start_at,b.sales_start)
        AND p.recorded_at < b.end_at
    ), outstanding AS (
      SELECT coalesce(sum(c.total-c.paid_amount),0) AS balance
      FROM public.restaurant_customer_credit c CROSS JOIN bounds b
      WHERE c.business_id=p_business_id AND c.recorded_at >= greatest(b.start_at,b.sales_start)
        AND c.recorded_at < b.end_at
    )
    SELECT jsonb_build_object('sales',sales.revenue,'sales_count',sales.order_count,
      'purchases',purchases.total,'consumables',purchases.consumables,'operating',expenses.operating,
      'personal',expenses.personal,'withdrawals',expenses.withdrawals,'payroll_paid',payroll.paid,
      'received',receipts.received+credit_payments.received,'outstanding',outstanding.balance,'commissions',fees.total,'known_cost',costs.known_cost,
      'unresolved',greatest(sales.order_count-costs.complete_count,0),
      'result',CASE WHEN sales.order_count=costs.complete_count
        THEN sales.revenue-costs.known_cost-expenses.operating-purchases.consumables-fees.total-payroll.paid END,
      'items',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.name,m.menu_item) FROM marginal m),'[]'::jsonb))
    FROM sales CROSS JOIN costs CROSS JOIN expenses CROSS JOIN purchases CROSS JOIN fees
      CROSS JOIN receipts CROSS JOIN credit_payments CROSS JOIN outstanding CROSS JOIN payroll
  );
END;
$$;
