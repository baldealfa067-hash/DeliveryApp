-- Recorded payments and completed orders predating the cashier share a source
-- for the summary and the chart. A receipt is included once even with many orders.
CREATE FUNCTION public.restaurant_recorded_sales(p_business_id uuid)
RETURNS TABLE(sold_at timestamptz, amount numeric, order_count bigint)
LANGUAGE sql STABLE SET search_path = ''
AS $$
  WITH start AS (
    SELECT coalesce((SELECT started_at FROM public.restaurant_operation_start
      WHERE business_id = p_business_id), '-infinity'::timestamptz) AS since
  )
  SELECT r.recorded_at, r.total, jsonb_array_length(r.orders)::bigint
  FROM public.restaurant_order_receipts r CROSS JOIN start
  WHERE r.business_id = p_business_id AND r.recorded_at >= start.since
  UNION ALL
  SELECT completion.sold_at, o.total, 1::bigint
  FROM public.orders o
  CROSS JOIN start
  CROSS JOIN LATERAL (
    SELECT coalesce(min(h.created_at), o.updated_at, o.created_at) AS sold_at
    FROM public.order_status_history h
    WHERE h.order_id = o.id AND h.status IN ('entregue','concluido')
  ) completion
  WHERE o.business_id = p_business_id AND o.status IN ('entregue','concluido')
    AND completion.sold_at >= start.since
    AND NOT EXISTS (SELECT 1 FROM public.restaurant_receipt_orders m WHERE m.order_id = o.id);
$$;

REVOKE ALL ON FUNCTION public.restaurant_recorded_sales(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_business_sales_stats(p_business_id uuid)
RETURNS TABLE(today_total numeric, today_count bigint, week_total numeric, week_count bigint,
  month_total numeric, month_count bigint, avg_ticket numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  local_today date := (now() AT TIME ZONE 'Africa/Bissau')::date;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_restaurant_permission(p_business_id,'finance'),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH sales AS (
    SELECT (s.sold_at AT TIME ZONE 'Africa/Bissau')::date AS sold_on, s.amount, s.order_count AS orders
    FROM public.restaurant_recorded_sales(p_business_id) s
    WHERE s.sold_at < (local_today + 1)::timestamp AT TIME ZONE 'Africa/Bissau'
  )
  SELECT
    coalesce(sum(amount) FILTER (WHERE sold_on = local_today),0),
    coalesce(sum(orders) FILTER (WHERE sold_on = local_today),0)::bigint,
    coalesce(sum(amount) FILTER (WHERE sold_on >= local_today - 6),0),
    coalesce(sum(orders) FILTER (WHERE sold_on >= local_today - 6),0)::bigint,
    coalesce(sum(amount) FILTER (WHERE sold_on >= date_trunc('month',local_today::timestamp)::date),0),
    coalesce(sum(orders) FILTER (WHERE sold_on >= date_trunc('month',local_today::timestamp)::date),0)::bigint,
    coalesce(round(sum(amount) / nullif(sum(orders),0)),0)
  FROM sales;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_business_daily_sales(p_business_id uuid,p_days integer DEFAULT 7)
RETURNS TABLE(day date,total numeric,order_count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  local_today date := (now() AT TIME ZONE 'Africa/Bissau')::date;
  number_of_days integer := least(greatest(coalesce(p_days,7),1),366);
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_restaurant_permission(p_business_id,'finance'),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH daily AS (
    SELECT (s.sold_at AT TIME ZONE 'Africa/Bissau')::date AS sold_on,
      sum(s.amount) AS amount, sum(s.order_count)::bigint AS orders
    FROM public.restaurant_recorded_sales(p_business_id) s
    WHERE s.sold_at >= (local_today - number_of_days + 1)::timestamp AT TIME ZONE 'Africa/Bissau'
      AND s.sold_at < (local_today + 1)::timestamp AT TIME ZONE 'Africa/Bissau'
    GROUP BY 1
  )
  SELECT local_today - d.offset_days,coalesce(daily.amount,0),coalesce(daily.orders,0)::bigint
  FROM generate_series(0,number_of_days - 1) AS d(offset_days)
  LEFT JOIN daily ON daily.sold_on = local_today - d.offset_days
  ORDER BY 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_business_sales_stats(uuid),public.get_business_daily_sales(uuid,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_business_sales_stats(uuid),public.get_business_daily_sales(uuid,integer) TO authenticated,service_role;
