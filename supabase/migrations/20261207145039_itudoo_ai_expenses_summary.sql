CREATE OR REPLACE FUNCTION public.itudoo_ai_expenses_summary(
  p_business_id uuid,
  p_start_date date,
  p_end_date date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  report jsonb;
  period_days integer;
  previous_total numeric;
  operational_total numeric;
BEGIN
  -- Seguranca: acesso exclusivo ao proprietario.
  IF auth.uid() IS NULL
    OR NOT coalesce(
      public.is_business_owner(p_business_id), false
    )
  THEN
    RAISE EXCEPTION 'Acesso negado'
      USING ERRCODE = '42501';
  END IF;

  -- Validacao do periodo.
  IF p_start_date IS NULL
    OR p_end_date IS NULL
    OR NOT isfinite(p_start_date)
    OR NOT isfinite(p_end_date)
    OR p_end_date < p_start_date
    OR p_end_date - p_start_date > 30
  THEN
    RAISE EXCEPTION 'Periodo invalido'
      USING ERRCODE = '22023';
  END IF;

  period_days := p_end_date - p_start_date + 1;

  WITH expenses AS (
    SELECT
      spent_on,
      kind,
      category,
      amount,
      payment_method
    FROM public.restaurant_expenses
    WHERE business_id = p_business_id
      AND spent_on BETWEEN p_start_date AND p_end_date
  )
  SELECT jsonb_build_object(
    'currency', 'XOF',
    'timezone', 'Africa/Bissau',
    'period_start', p_start_date,
    'period_end', p_end_date,
    'period_days', period_days,
    'generated_at', now(),

    'expense_count', count(*),

    'operational_expenses', coalesce(
      sum(amount) FILTER (
        WHERE kind = 'operational'
      ), 0
    ),

    'personal_expenses', coalesce(
      sum(amount) FILTER (
        WHERE kind = 'personal'
      ), 0
    ),

    'withdrawals', coalesce(
      sum(amount) FILTER (
        WHERE kind = 'withdrawal'
      ), 0
    ),

    'total_recorded_outflows', coalesce(sum(amount), 0),

    'uncategorized_operational_count', count(*) FILTER (
      WHERE kind = 'operational'
        AND category IS NULL
    ),

    'operational_expense_count', count(*) FILTER (
      WHERE kind = 'operational'
    ),

    'has_expense_records', count(*) > 0,

    'by_category', (
      SELECT coalesce(
        jsonb_agg(to_jsonb(c) ORDER BY c.total DESC),
        '[]'::jsonb
      )
      FROM (
        SELECT
          coalesce(category, 'uncategorized') AS category,
          count(*) AS expense_count,
          sum(amount) AS total
        FROM expenses
        WHERE kind = 'operational'
        GROUP BY coalesce(category, 'uncategorized')
      ) c
    ),

    'by_payment_method', (
      SELECT coalesce(
        jsonb_agg(to_jsonb(m) ORDER BY m.total DESC),
        '[]'::jsonb
      )
      FROM (
        SELECT
          payment_method,
          sum(amount) AS total
        FROM expenses
        WHERE kind = 'operational'
        GROUP BY payment_method
      ) m
    ),

    'daily_operational_expenses', (
      SELECT coalesce(
        jsonb_agg(to_jsonb(d) ORDER BY d.day),
        '[]'::jsonb
      )
      FROM (
        SELECT
          spent_on AS day,
          count(*) AS expense_count,
          sum(amount) AS total
        FROM expenses
        WHERE kind = 'operational'
        GROUP BY spent_on
      ) d
    )
  )
  INTO report
  FROM expenses;

  operational_total :=
    (report->>'operational_expenses')::numeric;

  -- Comparacao com periodo anterior de igual duracao.
  SELECT coalesce(sum(amount), 0)
  INTO previous_total
  FROM public.restaurant_expenses
  WHERE business_id = p_business_id
    AND kind = 'operational'
    AND spent_on >= p_start_date - period_days
    AND spent_on < p_start_date;

  RETURN report || jsonb_build_object(
    'previous_period_start', p_start_date - period_days,
    'previous_period_end', p_start_date - 1,
    'previous_operational_expenses', previous_total,

    'operational_expense_change',
      operational_total - previous_total,

    'operational_expense_change_percent',
      CASE WHEN previous_total > 0
        THEN round(
          (operational_total - previous_total)
          / previous_total * 100, 2
        )
        ELSE NULL
      END,

    'source', 'restaurant_expenses'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.itudoo_ai_expenses_summary(
  uuid, date, date
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.itudoo_ai_expenses_summary(
  uuid, date, date
) TO authenticated;
