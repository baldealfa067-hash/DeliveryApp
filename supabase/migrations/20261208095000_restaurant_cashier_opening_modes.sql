CREATE TABLE public.restaurant_cashier_settings (
  business_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('schedule', 'opening')),
  opens_at time NOT NULL,
  closes_at time NOT NULL,
  CHECK (mode <> 'schedule' OR opens_at <> closes_at)
);
CREATE TABLE public.restaurant_cashier_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  operator_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('schedule', 'opening')),
  opened_at timestamptz NOT NULL,
  scheduled_end timestamptz,
  closed_at timestamptz,
  counted_cash numeric(12,0),
  counted_orange numeric(12,0),
  expected_cash numeric,
  expected_orange numeric,
  sale_count bigint
);
ALTER TABLE public.restaurant_cashier_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_cashier_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_cashier_settings, public.restaurant_cashier_sessions FROM PUBLIC, anon, authenticated;
CREATE UNIQUE INDEX restaurant_cashier_one_open_session ON public.restaurant_cashier_sessions(business_id, operator_id)
  WHERE mode = 'opening' AND closed_at IS NULL;
CREATE UNIQUE INDEX restaurant_cashier_schedule_session ON public.restaurant_cashier_sessions(business_id, operator_id, opened_at)
  WHERE mode = 'schedule';
ALTER TABLE public.restaurant_order_receipts ADD COLUMN cashier_session_id uuid REFERENCES public.restaurant_cashier_sessions(id);
ALTER TABLE public.restaurant_customer_credit_payments ADD COLUMN cashier_session_id uuid REFERENCES public.restaurant_cashier_sessions(id);
CREATE INDEX restaurant_receipts_session_idx ON public.restaurant_order_receipts(cashier_session_id) WHERE cashier_session_id IS NOT NULL;
CREATE INDEX restaurant_credit_session_idx ON public.restaurant_customer_credit_payments(cashier_session_id) WHERE cashier_session_id IS NOT NULL;

CREATE FUNCTION public.get_restaurant_cashier_settings(p_business_id uuid)
RETURNS TABLE(mode text, opens_at time, closes_at time)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT s.mode, s.opens_at, s.closes_at FROM public.restaurant_cashier_settings s
  WHERE s.business_id = p_business_id AND auth.uid() IS NOT NULL
    AND public.has_restaurant_permission(p_business_id, 'orders');
$$;

CREATE FUNCTION public.set_restaurant_cashier_settings(p_business_id uuid, p_mode text, p_opens_at time, p_closes_at time)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_business_owner(p_business_id), false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('cashier_session:' || p_business_id, 0));
  IF EXISTS (SELECT 1 FROM public.restaurant_cashier_sessions s
    WHERE s.business_id = p_business_id AND s.closed_at IS NULL
      AND (s.scheduled_end IS NULL OR s.scheduled_end > clock_timestamp())) THEN
    RAISE EXCEPTION 'Fecha os turnos ativos antes de mudar o modo de abertura.' USING ERRCODE = 'PT409';
  END IF;
  INSERT INTO public.restaurant_cashier_settings VALUES (p_business_id, p_mode, p_opens_at, p_closes_at)
  ON CONFLICT (business_id) DO UPDATE SET mode = excluded.mode, opens_at = excluded.opens_at, closes_at = excluded.closes_at;
END;
$$;

CREATE FUNCTION public.assign_restaurant_cashier_session() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  config public.restaurant_cashier_settings%ROWTYPE;
  session public.restaurant_cashier_sessions%ROWTYPE;
  current_at timestamptz;
  local_at timestamp;
  start_day date;
  window_start timestamptz;
  window_end timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('cashier_session:' || NEW.business_id, 0));
  SELECT * INTO config FROM public.restaurant_cashier_settings WHERE business_id = NEW.business_id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  current_at := clock_timestamp();
  IF config.mode = 'opening' THEN
    SELECT * INTO session FROM public.restaurant_cashier_sessions s
    WHERE s.business_id = NEW.business_id AND s.operator_id = NEW.recorded_by
      AND s.mode = 'opening' AND s.closed_at IS NULL;
    IF NOT FOUND THEN
      INSERT INTO public.restaurant_cashier_sessions(business_id, operator_id, mode, opened_at)
      VALUES (NEW.business_id, NEW.recorded_by, 'opening', current_at) RETURNING * INTO session;
    END IF;
  ELSE
    local_at := current_at AT TIME ZONE 'Africa/Bissau';
    start_day := local_at::date - CASE WHEN local_at::time < config.opens_at THEN 1 ELSE 0 END;
    window_start := (start_day + config.opens_at) AT TIME ZONE 'Africa/Bissau';
    window_end := (start_day + CASE WHEN config.closes_at < config.opens_at THEN 1 ELSE 0 END + config.closes_at)
      AT TIME ZONE 'Africa/Bissau';
    IF current_at >= window_end THEN
      RAISE EXCEPTION 'O caixa está fora do horário de abertura.' USING ERRCODE = 'PT409';
    END IF;
    SELECT * INTO session FROM public.restaurant_cashier_sessions s
    WHERE s.business_id = NEW.business_id AND s.operator_id = NEW.recorded_by
      AND s.mode = 'schedule' AND s.opened_at = window_start;
    IF NOT FOUND THEN
      INSERT INTO public.restaurant_cashier_sessions(business_id, operator_id, mode, opened_at, scheduled_end)
      VALUES (NEW.business_id, NEW.recorded_by, 'schedule', window_start, window_end) RETURNING * INTO session;
    ELSIF session.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'O turno deste horário já foi fechado.' USING ERRCODE = 'PT409';
    END IF;
  END IF;
  NEW.cashier_session_id := session.id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER assign_cashier_session_receipt BEFORE INSERT ON public.restaurant_order_receipts
FOR EACH ROW EXECUTE FUNCTION public.assign_restaurant_cashier_session();
CREATE TRIGGER assign_cashier_session_credit BEFORE INSERT ON public.restaurant_customer_credit_payments
FOR EACH ROW EXECUTE FUNCTION public.assign_restaurant_cashier_session();

CREATE FUNCTION public.restaurant_cashier_session_totals(p_session_id uuid)
RETURNS TABLE(sale_count bigint, cash numeric, orange numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH received AS (
    SELECT r.method, r.total - v.void_amount AS amount, jsonb_array_length(r.orders) > v.void_count AS counted
    FROM public.restaurant_order_receipts r
    CROSS JOIN LATERAL public.restaurant_receipt_void_balance(r.order_id) v
    WHERE r.cashier_session_id = p_session_id
    UNION ALL
    SELECT p.method, p.amount, true FROM public.restaurant_customer_credit_payments p
    WHERE p.cashier_session_id = p_session_id
  )
  SELECT count(*) FILTER (WHERE counted), coalesce(sum(amount) FILTER (WHERE method = 'cash'), 0),
    coalesce(sum(amount) FILTER (WHERE method = 'orange_money'), 0)
  FROM received;
$$;

CREATE FUNCTION public.get_restaurant_cashier_sessions(p_business_id uuid)
RETURNS TABLE(id uuid, mode text, opened_at timestamptz, scheduled_end timestamptz, closed_at timestamptz,
  sale_count bigint, cash numeric, orange numeric, counted_cash numeric, counted_orange numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT s.id, s.mode, s.opened_at, s.scheduled_end, s.closed_at,
    coalesce(s.sale_count, t.sale_count), coalesce(s.expected_cash, t.cash), coalesce(s.expected_orange, t.orange),
    s.counted_cash, s.counted_orange
  FROM (
    SELECT * FROM public.restaurant_cashier_sessions x
    WHERE x.business_id = p_business_id AND x.operator_id = auth.uid()
      AND public.has_restaurant_permission(p_business_id, 'orders')
    ORDER BY (x.closed_at IS NULL) DESC, x.opened_at DESC LIMIT 30
  ) s
  LEFT JOIN LATERAL public.restaurant_cashier_session_totals(s.id) t ON s.closed_at IS NULL
  ORDER BY (s.closed_at IS NULL) DESC, s.opened_at DESC;
$$;

CREATE FUNCTION public.close_restaurant_cashier_session(p_business_id uuid, p_session_id uuid,
  p_cash numeric, p_orange numeric, p_expected_cash numeric, p_expected_orange numeric, p_expected_sales bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  session public.restaurant_cashier_sessions%ROWTYPE;
  totals record;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_restaurant_permission(p_business_id, 'orders'), false) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;
  IF NOT coalesce(p_cash BETWEEN 0 AND 999999999 AND p_orange BETWEEN 0 AND 999999999
    AND trunc(p_cash) = p_cash AND trunc(p_orange) = p_orange, false) THEN
    RAISE EXCEPTION 'Contagem inválida' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('cashier_session:' || p_business_id, 0));
  SELECT * INTO session FROM public.restaurant_cashier_sessions s
  WHERE s.id = p_session_id AND s.business_id = p_business_id AND s.operator_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Turno não encontrado' USING ERRCODE = '42501'; END IF;
  IF session.closed_at IS NOT NULL THEN
    IF (session.counted_cash, session.counted_orange) IS NOT DISTINCT FROM (p_cash, p_orange) THEN RETURN; END IF;
    RAISE EXCEPTION 'O turno já foi fechado.' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO totals FROM public.restaurant_cashier_session_totals(p_session_id);
  IF (totals.cash, totals.orange, totals.sale_count) IS DISTINCT FROM (p_expected_cash, p_expected_orange, p_expected_sales) THEN
    RAISE EXCEPTION 'Os recebimentos mudaram. Revê os valores antes de fechar.' USING ERRCODE = 'PT409';
  END IF;
  UPDATE public.restaurant_cashier_sessions SET closed_at = clock_timestamp(), counted_cash = p_cash,
    counted_orange = p_orange, expected_cash = totals.cash, expected_orange = totals.orange, sale_count = totals.sale_count
  WHERE id = p_session_id;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_restaurant_cashier_session(), public.restaurant_cashier_session_totals(uuid),
  public.get_restaurant_cashier_settings(uuid), public.set_restaurant_cashier_settings(uuid,text,time,time),
  public.get_restaurant_cashier_sessions(uuid),
  public.close_restaurant_cashier_session(uuid,uuid,numeric,numeric,numeric,numeric,bigint)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_restaurant_cashier_settings(uuid),
  public.set_restaurant_cashier_settings(uuid,text,time,time), public.get_restaurant_cashier_sessions(uuid),
  public.close_restaurant_cashier_session(uuid,uuid,numeric,numeric,numeric,numeric,bigint) TO authenticated;
