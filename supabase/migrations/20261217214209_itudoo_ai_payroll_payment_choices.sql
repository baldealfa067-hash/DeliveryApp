-- Minimal private choices for one already-made salary payment review.
CREATE FUNCTION public.itudoo_ai_payroll_payment_choices(p_business_id uuid, p_month date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid := itudoo_ai_pilot_private.require_phase1_owner(p_business_id);
  report jsonb;
BEGIN
  IF p_month IS DISTINCT FROM date_trunc('month',public.restaurant_business_day(now()))::date THEN
    RAISE EXCEPTION 'O mês da revisão tem de ser o atual' USING ERRCODE='22023';
  END IF;
  report:=public.itudoo_ai_payroll_pending_month(p_business_id,p_month);
  RETURN jsonb_build_object('month',p_month,'pending_count',report->'pending_count','rows',
    coalesce((SELECT jsonb_agg(jsonb_build_object('employee_id',r.employee_id,'name',r.name,'balance',r.balance,
      'ambiguous',EXISTS(SELECT 1 FROM public.restaurant_employees e
        WHERE e.business_id=p_business_id AND e.id<>r.employee_id
          AND itudoo_ai_pilot_private.stock_key(regexp_replace(normalize(e.name,NFC),'[[:space:]]+',' ','g'))=
            itudoo_ai_pilot_private.stock_key(regexp_replace(normalize(r.name,NFC),'[[:space:]]+',' ','g')))) ORDER BY r.name,r.employee_id)
      FROM jsonb_to_recordset(report->'rows') AS r(employee_id uuid,name text,balance numeric)), '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_payroll_payment_choices(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_payroll_payment_choices(uuid,date) TO authenticated;
