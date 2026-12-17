-- Read-only payroll assistant foundation; payroll records never enter the model prompt.
-- Mirrors RestaurantPayroll's stored-month / first-month / regular-month precedence.
CREATE FUNCTION public.itudoo_ai_payroll_pending_month(p_business_id uuid, p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  current_day date := public.restaurant_business_day(now());
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id), false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;
  IF p_month IS NULL OR NOT isfinite(p_month) OR extract(day FROM p_month) <> 1
    OR p_month < DATE '1900-01-01'
    OR p_month > date_trunc('month', current_day)::date THEN
    RAISE EXCEPTION 'Mês inválido' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH month_payments AS (
      SELECT pay.employee_id, sum(pay.amount) AS paid
      FROM public.restaurant_payroll_payments pay
      JOIN public.restaurant_employees e ON e.id = pay.employee_id
      WHERE pay.month = p_month AND e.business_id = p_business_id
      GROUP BY pay.employee_id
    ), amounts AS (
      SELECT e.id, e.name, coalesce(bill.amount, CASE
        WHEN date_trunc('month', e.started_on)::date = p_month THEN e.first_month_salary
        ELSE e.monthly_salary END) AS expected, coalesce(p.paid, 0) AS paid
      FROM public.restaurant_employees e
      LEFT JOIN public.restaurant_payroll_months bill ON bill.employee_id = e.id AND bill.month = p_month
      LEFT JOIN month_payments p ON p.employee_id = e.id
      WHERE e.business_id = p_business_id
        AND e.started_on <= current_day
        AND e.started_on < (p_month + interval '1 month')::date
    ), pending AS (
      SELECT id, name, expected - paid AS balance, CASE WHEN paid = 0 THEN 'unpaid' ELSE 'partial' END AS state
      FROM amounts WHERE expected > paid
    ), limited AS (
      SELECT * FROM pending ORDER BY name, id LIMIT 50
    )
    SELECT jsonb_build_object('month', p_month,
      'pending_count', (SELECT count(*) FROM pending),
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('employee_id', id, 'name', name,
        'balance', balance, 'state', state) ORDER BY name, id) FROM limited), '[]'::jsonb))
  );
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_payroll_pending_month(uuid,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_payroll_pending_month(uuid,date) TO authenticated;
