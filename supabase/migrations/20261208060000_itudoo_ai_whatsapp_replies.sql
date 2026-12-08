CREATE TABLE public.itudoo_ai_whatsapp_context (
  business_id uuid PRIMARY KEY REFERENCES public.itudoo_ai_whatsapp_links(business_id) ON DELETE CASCADE,
  confirmed_at timestamptz NOT NULL,
  topic text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.itudoo_ai_whatsapp_context ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.itudoo_ai_whatsapp_context FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.itudoo_ai_whatsapp_reply_report(
  p_phone text, p_message_id text, p_topic text, p_from date, p_to date
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  linked public.itudoo_ai_whatsapp_links%ROWTYPE;
  report jsonb;
  previous_topic text;
  original_subject text := current_setting('request.jwt.claim.sub', true);
BEGIN
  SELECT l.* INTO linked FROM public.itudoo_ai_whatsapp_links l
  JOIN public.profiles p ON p.id = l.business_id AND p.user_id = l.owner_id
  WHERE l.phone = p_phone FOR SHARE OF l, p;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF p_topic IS NULL THEN
    SELECT c.topic INTO previous_topic FROM public.itudoo_ai_whatsapp_context c
    WHERE c.business_id = linked.business_id AND c.confirmed_at = linked.confirmed_at
      AND c.updated_at > now() - interval '30 minutes';
    RETURN jsonb_build_object('previous_topic', previous_topic);
  END IF;

  INSERT INTO public.itudoo_ai_whatsapp_events(message_id) VALUES (p_message_id)
  ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF p_topic = 'help' THEN RETURN '{}'::jsonb; END IF;

  PERFORM set_config('request.jwt.claim.sub', linked.owner_id::text, true);
  PERFORM public.itudoo_ai_validate_period(linked.business_id, p_from, p_to);
  report := CASE p_topic
    WHEN 'sales' THEN public.itudoo_ai_sales_summary(linked.business_id, public.restaurant_business_day_start(p_from), public.restaurant_business_day_start(p_to+1))
    WHEN 'expenses' THEN public.itudoo_ai_expenses_summary(linked.business_id,p_from,p_to)
    WHEN 'stock' THEN public.itudoo_ai_stock_summary(linked.business_id)
    WHEN 'suppliers' THEN public.itudoo_ai_supplier_summary(linked.business_id,p_from,p_to)
    WHEN 'customer_debt' THEN public.itudoo_ai_customer_debt_summary(linked.business_id,p_from,p_to)
    WHEN 'employees' THEN public.itudoo_ai_employee_summary(linked.business_id,p_from,p_to)
    WHEN 'cash' THEN public.itudoo_ai_cash_summary(linked.business_id,p_from,p_to)
    WHEN 'profit' THEN public.itudoo_ai_profit_summary(linked.business_id,p_from,p_to)
    WHEN 'all' THEN public.itudoo_ai_business_report(linked.business_id,p_from,p_to)
  END;
  PERFORM set_config('request.jwt.claim.sub', coalesce(original_subject, ''), true);
  IF report IS NULL THEN RAISE EXCEPTION 'Relatório inválido'; END IF;

  INSERT INTO public.itudoo_ai_whatsapp_context VALUES (linked.business_id, linked.confirmed_at, p_topic, now())
  ON CONFLICT (business_id) DO UPDATE
  SET confirmed_at = excluded.confirmed_at, topic = excluded.topic, updated_at = excluded.updated_at;
  RETURN report;
END;
$$;
REVOKE ALL ON FUNCTION public.itudoo_ai_whatsapp_reply_report(text,text,text,date,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.itudoo_ai_whatsapp_reply_report(text,text,text,date,date) TO service_role;
