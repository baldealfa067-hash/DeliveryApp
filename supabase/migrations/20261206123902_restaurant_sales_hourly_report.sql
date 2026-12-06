CREATE FUNCTION public.get_restaurant_pos_sales_window(p_business_id uuid, p_start_at timestamptz, p_end_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_restaurant_permission(p_business_id, 'finance'), false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;
  IF p_start_at IS NULL OR p_end_at IS NULL OR NOT isfinite(p_start_at) OR NOT isfinite(p_end_at)
    OR p_end_at <= p_start_at OR p_end_at - p_start_at > interval '31 days' THEN
    RAISE EXCEPTION 'Período inválido' USING ERRCODE = '22023';
  END IF;
  RETURN (
  WITH bounds AS (
    SELECT greatest(p_start_at,
      coalesce((SELECT started_at FROM public.restaurant_operation_start WHERE business_id=p_business_id), '-infinity'::timestamptz)) AS starts_at,
      p_end_at AS ends_at
  ), sales AS (
    SELECT r.recorded_at AS sold_at, r.recorded_by AS actor, r.cashier_name AS name,
      'manual'::text AS channel, greatest(r.total - v.void_amount, 0) AS net,
      greatest(jsonb_array_length(r.orders) - v.void_count, 0) AS qty, ARRAY(
        SELECT o.order_number::text
        FROM public.restaurant_receipt_orders m JOIN public.orders o ON o.id=m.order_id
        WHERE m.receipt_id=r.order_id AND o.status IN ('concluido','entregue')
        ORDER BY o.order_number
      ) AS refs
    FROM public.restaurant_order_receipts r CROSS JOIN bounds b
    CROSS JOIN LATERAL public.restaurant_receipt_void_balance(r.order_id) v
    WHERE r.business_id=p_business_id AND r.recorded_at >= b.starts_at AND r.recorded_at < b.ends_at
    UNION ALL
    SELECT coalesce(completed.created_at, o.updated_at, o.created_at), attributed.actor, NULL::text,
      CASE WHEN o.source='manual' THEN 'manual' ELSE 'online' END,
      o.total, 1::bigint, ARRAY[o.order_number::text]
    FROM public.orders o CROSS JOIN bounds b
    LEFT JOIN public.restaurant_online_payment_operator online_payment ON online_payment.order_id=o.id
    LEFT JOIN LATERAL (
      SELECT h.created_at, h.created_by FROM public.order_status_history h
      WHERE h.order_id=o.id AND h.status IN ('entregue','concluido')
      ORDER BY h.created_at LIMIT 1
    ) completed ON true
    LEFT JOIN public.restaurant_team team ON team.business_id=o.business_id AND team.user_id=completed.created_by
    LEFT JOIN public.profiles owner ON owner.id=o.business_id AND owner.user_id=completed.created_by
    CROSS JOIN LATERAL (
      SELECT coalesce(online_payment.recorded_by, team.user_id, owner.user_id) AS actor
    ) attributed
    WHERE o.business_id=p_business_id AND o.status IN ('concluido','entregue')
      AND coalesce(completed.created_at, o.updated_at, o.created_at) >= b.starts_at
      AND coalesce(completed.created_at, o.updated_at, o.created_at) < b.ends_at
      AND NOT EXISTS (SELECT 1 FROM public.restaurant_receipt_orders m WHERE m.order_id=o.id)
  ), report_rows AS (
    SELECT s.sold_at, (s.sold_at AT TIME ZONE 'Africa/Bissau')::date AS sold_on,
      s.actor AS employee_id, coalesce(nullif(u.raw_user_meta_data->>'full_name',''), s.name,
        nullif(u.phone,''), regexp_replace(u.email::text, '^r([0-9]+)@deliveryapp[.]gw$', '\1')) AS employee_name,
      s.channel AS origin, s.net AS amount, s.qty AS order_count, s.refs AS order_numbers
    FROM sales s LEFT JOIN auth.users u ON u.id=s.actor
    WHERE s.qty > 0
  ), credit AS (
    SELECT coalesce(sum(c.total),0) AS sold, coalesce(sum(c.paid_amount),0) AS received
    FROM public.restaurant_customer_credit c CROSS JOIN bounds b
    WHERE c.business_id=p_business_id AND c.recorded_at >= b.starts_at AND c.recorded_at < b.ends_at
  )
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.sold_at DESC, r.order_numbers, r.employee_id) FROM report_rows r), '[]'::jsonb),
    'credit', (SELECT to_jsonb(c) FROM credit c)
  )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_restaurant_pos_sales_window(uuid,timestamptz,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_restaurant_pos_sales_window(uuid,timestamptz,timestamptz) TO authenticated;
