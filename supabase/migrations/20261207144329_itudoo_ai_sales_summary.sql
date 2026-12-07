CREATE OR REPLACE FUNCTION public.itudoo_ai_sales_summary(
  p_business_id uuid,
  p_start_at timestamptz,
  p_end_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  report jsonb;
  total_sales numeric;
  total_orders bigint;
  manual_sales numeric;
  online_sales numeric;
BEGIN
  -- Apenas o proprietario pode consultar.
  IF auth.uid() IS NULL
    OR NOT coalesce(
      public.is_business_owner(p_business_id), false
    )
  THEN
    RAISE EXCEPTION 'Acesso negado'
      USING ERRCODE = '42501';
  END IF;

  -- Validacao do periodo.
  IF p_start_at IS NULL
    OR p_end_at IS NULL
    OR NOT isfinite(p_start_at)
    OR NOT isfinite(p_end_at)
    OR p_end_at <= p_start_at
    OR p_end_at - p_start_at > interval '31 days'
  THEN
    RAISE EXCEPTION 'Periodo invalido'
      USING ERRCODE = '22023';
  END IF;

  -- Reutiliza o motor comercial existente.
  report := public.get_restaurant_pos_sales_window(
    p_business_id,
    p_start_at,
    p_end_at
  );

  SELECT
    coalesce(sum(r.amount), 0),
    coalesce(sum(r.order_count), 0),
    coalesce(sum(r.amount)
      FILTER (WHERE r.origin = 'manual'), 0),
    coalesce(sum(r.amount)
      FILTER (WHERE r.origin = 'online'), 0)
  INTO
    total_sales,
    total_orders,
    manual_sales,
    online_sales
  FROM jsonb_to_recordset(report->'rows')
    AS r(
      amount numeric,
      order_count bigint,
      origin text
    );

  RETURN jsonb_build_object(
    'currency', 'XOF',
    'timezone', 'Africa/Bissau',
    'period_start', p_start_at,
    'period_end', p_end_at,
    'generated_at', now(),

    'recorded_sales', total_sales,
    'order_count', total_orders,
    'manual_sales', manual_sales,
    'online_sales', online_sales,

    'average_order_value',
      CASE WHEN total_orders > 0
        THEN round(total_sales / total_orders, 2)
        ELSE NULL
      END,

    'credit_sales', coalesce(
      (report->'credit'->>'sold')::numeric, 0
    ),

    'credit_received_for_period_sales', coalesce(
      (report->'credit'->>'received')::numeric, 0
    ),

    'has_recorded_orders', total_orders > 0,
    'profit_available', false,
    'source', 'get_restaurant_pos_sales_window'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.itudoo_ai_sales_summary(
  uuid, timestamptz, timestamptz
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.itudoo_ai_sales_summary(
  uuid, timestamptz, timestamptz
) TO authenticated;
