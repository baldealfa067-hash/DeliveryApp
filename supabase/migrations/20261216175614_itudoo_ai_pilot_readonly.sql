CREATE FUNCTION public.itudoo_ai_supplier_detail(p_business_id uuid,p_supplier_name text,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  selected_id uuid;
  selected_name text;
  matches integer;
BEGIN
  PERFORM public.itudoo_ai_validate_period(p_business_id,p_from,p_to);
  SELECT count(*), min(id::text)::uuid, min(name) INTO matches, selected_id,selected_name
    FROM public.restaurant_suppliers WHERE business_id=p_business_id
      AND lower(btrim(name))=lower(btrim(p_supplier_name));
  IF matches<>1 THEN RETURN jsonb_build_object('matched',false); END IF;
  RETURN (
    SELECT jsonb_build_object('matched',true,'supplier_name',selected_name,
      'purchase_count',count(*) FILTER (WHERE p.purchased_on BETWEEN p_from AND p_to),
      'purchases_total',coalesce(sum(p.total) FILTER (WHERE p.purchased_on BETWEEN p_from AND p_to),0),
      'current_outstanding',coalesce(sum(p.total-p.paid_amount),0),
      'payments_in_period',coalesce((SELECT sum(pay.payment_amount) FROM public.restaurant_supplier_payments pay
        JOIN public.restaurant_purchases pp ON pp.id=pay.purchase_id AND pp.business_id=pay.business_id
        WHERE pay.business_id=p_business_id AND pp.supplier_id=selected_id
          AND pay.recorded_at>=public.restaurant_business_day_start(p_from)
          AND pay.recorded_at<public.restaurant_business_day_start(p_to+1)),0))
    FROM public.restaurant_purchases p
    WHERE p.business_id=p_business_id AND p.supplier_id=selected_id
  );
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_supplier_detail(uuid,text,date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_supplier_detail(uuid,text,date,date) TO authenticated;
-- Printable sales aggregates, using the existing recorded-sales source.
CREATE FUNCTION public.itudoo_ai_sales_export(p_business_id uuid,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  local_today date := ((now() AT TIME ZONE 'Africa/Bissau') - interval '8 hours')::date;
  result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF (p_from IS NULL) <> (p_to IS NULL) OR
     (p_from IS NOT NULL AND (NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_to < p_from OR p_to > local_today)) THEN
    RAISE EXCEPTION 'Período inválido' USING ERRCODE='22023';
  END IF;

  WITH sales AS (
    SELECT ((s.sold_at AT TIME ZONE 'Africa/Bissau') - interval '8 hours')::date AS day, s.amount, s.order_count
    FROM public.restaurant_recorded_sales(p_business_id) s
    WHERE s.sold_at <= now()
      AND (p_from IS NULL OR s.sold_at >= (p_from + time '08:00') AT TIME ZONE 'Africa/Bissau')
      AND (p_to IS NULL OR s.sold_at < (p_to + 1 + time '08:00') AT TIME ZONE 'Africa/Bissau')
  ), buckets AS (
    SELECT to_char(s.day,'YYYY-MM') AS month, sum(s.amount) AS amount,
           sum(s.order_count) AS orders, min(s.day) AS first, max(s.day) AS last
    FROM sales s GROUP BY 1
  )
  SELECT jsonb_build_object(
    'rows',coalesce(jsonb_agg(jsonb_build_object('month',b.month,'amount',b.amount,'orders',b.orders) ORDER BY b.month),'[]'::jsonb),
    'first_day',min(b.first),'last_day',max(b.last),'from',p_from,'to',p_to)
  INTO result FROM buckets b;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_sales_export(uuid,date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_sales_export(uuid,date,date) TO authenticated;

CREATE SCHEMA IF NOT EXISTS itudoo_ai_pilot_private;
REVOKE ALL ON SCHEMA itudoo_ai_pilot_private FROM PUBLIC, anon, authenticated;
CREATE TABLE itudoo_ai_pilot_private.owners (
  business_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE itudoo_ai_pilot_private.usage (
  business_id uuid NOT NULL REFERENCES itudoo_ai_pilot_private.owners(business_id) ON DELETE CASCADE,
  day date NOT NULL,
  calls integer NOT NULL CHECK (calls BETWEEN 1 AND 8),
  PRIMARY KEY (business_id, day)
);
ALTER TABLE itudoo_ai_pilot_private.owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE itudoo_ai_pilot_private.usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA itudoo_ai_pilot_private FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.itudoo_ai_pilot_access(p_business_id uuid,p_actor_id uuid,p_reserve boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM itudoo_ai_pilot_private.owners a JOIN public.profiles p ON p.id=a.business_id
    WHERE a.business_id=p_business_id AND a.owner_id=p_actor_id
      AND p.user_id=a.owner_id AND a.enabled FOR SHARE OF a
  ) THEN RETURN false; END IF;
  IF p_reserve IS NOT TRUE THEN RETURN true; END IF;
  INSERT INTO itudoo_ai_pilot_private.usage AS u(business_id,day,calls)
    VALUES(p_business_id,public.restaurant_business_day(now()),1)
    ON CONFLICT(business_id,day) DO UPDATE SET calls=u.calls+1 WHERE u.calls<8;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_pilot_access(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_pilot_access(uuid,uuid,boolean) TO service_role;
