CREATE TABLE public.restaurant_sales_shift_reports (
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  PRIMARY KEY (business_id, starts_at)
);
ALTER TABLE public.restaurant_sales_shift_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_sales_shift_reports FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.get_restaurant_sales_shift(p_business_id uuid)
RETURNS TABLE(shift_date date, start_time text, is_today boolean, total numeric, order_count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_restaurant_permission(p_business_id,'finance'),false) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH selected_shift AS (
    SELECT s.starts_at,s.ends_at FROM public.restaurant_sales_shift_reports s
    WHERE s.business_id=p_business_id AND s.starts_at<=now()
    ORDER BY s.starts_at DESC LIMIT 1
  )
  SELECT (s.starts_at AT TIME ZONE 'Africa/Bissau')::date,
    to_char(s.starts_at AT TIME ZONE 'Africa/Bissau','HH24:MI'),
    (s.starts_at AT TIME ZONE 'Africa/Bissau')::date=(now() AT TIME ZONE 'Africa/Bissau')::date,
    coalesce(sum(paid.amount),0),count(paid.order_id)
  FROM selected_shift s
  LEFT JOIN LATERAL (
    SELECT m.order_id,o.total AS amount
    FROM public.restaurant_order_receipts r
    JOIN public.restaurant_receipt_orders m ON m.receipt_id=r.order_id
    JOIN public.orders o ON o.id=m.order_id AND o.business_id=r.business_id
    WHERE r.business_id=p_business_id
      AND r.recorded_at>=s.starts_at AND r.recorded_at<s.ends_at
      AND o.created_at>=s.starts_at AND o.created_at<s.ends_at
  ) paid ON true
  GROUP BY s.starts_at;
END;
$$;

REVOKE ALL ON FUNCTION public.get_restaurant_sales_shift(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_restaurant_sales_shift(uuid) TO authenticated;
