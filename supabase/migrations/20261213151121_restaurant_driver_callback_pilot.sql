-- Disabled by default. Only an operator can enrol the approved pilot restaurant.
CREATE TABLE public.restaurant_driver_callback_pilot (
  business_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE
);
ALTER TABLE public.restaurant_driver_callback_pilot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restaurant_driver_callback_pilot FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.restaurant_driver_callback_pilot TO service_role;

CREATE TABLE public.driver_restaurant_callback_consent (
  driver_id uuid PRIMARY KEY REFERENCES public.drivers(id) ON DELETE CASCADE,
  allowed boolean NOT NULL
);
ALTER TABLE public.driver_restaurant_callback_consent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_restaurant_callback_consent FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.get_driver_restaurant_callback()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(c.allowed, false)
  FROM public.drivers dr LEFT JOIN public.driver_restaurant_callback_consent c ON c.driver_id = dr.id
  WHERE dr.user_id = auth.uid();
$$;

CREATE FUNCTION public.set_driver_restaurant_callback(p_allowed boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_allowed IS NULL THEN RAISE EXCEPTION 'Operação indisponível'; END IF;
  -- Serialize consent changes with offer preparation by locking the driver.
  PERFORM 1 FROM public.drivers WHERE user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Motorista não encontrado'; END IF;
  INSERT INTO public.driver_restaurant_callback_consent (driver_id, allowed)
  SELECT id, p_allowed FROM public.drivers WHERE user_id = auth.uid()
  ON CONFLICT (driver_id) DO UPDATE SET allowed = EXCLUDED.allowed;
  RETURN p_allowed;
END;
$$;

-- The fallback does not require fresh GPS: a driver may be away from the app.
-- Keep opt-in, availability, conflicting offers and geographic coverage checks.
CREATE FUNCTION public.restaurant_callback_candidate(p_driver uuid, p_delivery uuid, p_bairro text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.dispatch_driver_can_keep_offer(p_driver) AND EXISTS (
    SELECT 1 FROM public.drivers dr
    LEFT JOIN public.driver_delivery_coverage dc ON dc.driver_id = dr.id
    LEFT JOIN public.fleet_delivery_coverage fc ON fc.fleet_id = dr.fleet_id
    JOIN public.driver_restaurant_callback_consent c ON c.driver_id = dr.id
    WHERE dr.id = p_driver AND c.allowed
      AND regexp_replace(dr.phone, '[^0-9]', '', 'g') ~ '^[0-9]{7,15}$'
      AND EXISTS (
        SELECT 1 FROM unnest(coalesce(dc.neighborhoods, fc.neighborhoods)) AS zone(name)
        WHERE nullif(btrim(p_bairro), '') IS NOT NULL AND lower(btrim(zone.name)) = lower(btrim(p_bairro))
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.dispatch_attempts a
        WHERE a.driver_id = dr.id AND a.outcome = 'pendente'
          AND a.delivery_id <> p_delivery
      )
  );
$$;

-- For this path a pending delivery is created when the restaurant marks it ready.
-- Reusing the existing retry timestamp avoids a second order state machine.
CREATE FUNCTION public.get_restaurant_driver_callbacks(p_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v record;
  v_until timestamptz;
BEGIN
  SELECT d.id, o.bairro, d.created_at, d.dispatch_retried_at INTO v
  FROM public.orders o JOIN public.deliveries d ON d.order_id = o.id
  JOIN public.restaurant_driver_callback_pilot p ON p.business_id = o.business_id
  WHERE o.id = p_order_id AND o.source = 'app' AND o.consumption_option = 'entrega'
    AND o.status IN ('pronto', 'aguardando_motorista')
    AND d.status = 'pendente' AND d.driver_id IS NULL
    AND auth.uid() IS NOT NULL AND public.has_restaurant_permission(o.business_id, 'orders')
  ORDER BY d.created_at DESC, d.id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_until := greatest(v.created_at, v.dispatch_retried_at) + interval '30 minutes';
  RETURN jsonb_build_object('expires_at', v_until, 'expired', statement_timestamp() >= v_until, 'drivers',
    CASE WHEN statement_timestamp() >= v_until THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', dr.id, 'name', dr.name) ORDER BY dr.name, dr.id)
      FROM public.drivers dr WHERE public.restaurant_callback_candidate(dr.id, v.id, v.bairro)
        AND NOT EXISTS (
          SELECT 1 FROM public.dispatch_attempts a WHERE a.delivery_id = v.id
            AND a.outcome = 'pendente' AND a.expires_at > statement_timestamp() AND a.driver_id <> dr.id
        )
    ), '[]'::jsonb) END);
END;
$$;

-- Prepare (or extend) an actionable offer before revealing the number. No
-- assignment is made here: the existing driver-only accept RPC remains in charge.
CREATE FUNCTION public.prepare_restaurant_driver_callback(p_order_id uuid, p_driver_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_delivery public.deliveries%ROWTYPE;
  v_driver public.drivers%ROWTYPE;
  v_offer public.dispatch_attempts%ROWTYPE;
  v_until timestamptz;
  v_phone text;
BEGIN
  SELECT o.* INTO v_order FROM public.orders o
  JOIN public.restaurant_driver_callback_pilot p ON p.business_id = o.business_id
  WHERE o.id = p_order_id AND o.source = 'app' AND o.consumption_option = 'entrega'
    AND o.status IN ('pronto', 'aguardando_motorista')
    AND auth.uid() IS NOT NULL AND public.has_restaurant_permission(o.business_id, 'orders')
  FOR UPDATE OF o;
  IF NOT FOUND THEN RAISE EXCEPTION 'Chamada indisponível'; END IF;

  SELECT d.* INTO v_delivery FROM public.deliveries d
  WHERE d.order_id = v_order.id AND d.status = 'pendente' AND d.driver_id IS NULL
  ORDER BY d.created_at DESC, d.id DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Chamada indisponível'; END IF;
  v_until := greatest(v_delivery.created_at, v_delivery.dispatch_retried_at) + interval '30 minutes';
  IF v_until <= clock_timestamp() THEN RAISE EXCEPTION 'O prazo terminou'; END IF;

  SELECT * INTO v_driver FROM public.drivers WHERE id = p_driver_id FOR UPDATE;
  IF NOT FOUND OR NOT public.restaurant_callback_candidate(p_driver_id, v_delivery.id, v_order.bairro)
  THEN RAISE EXCEPTION 'Motorista indisponível'; END IF;

  UPDATE public.dispatch_attempts SET outcome = 'expirada', resolved_at = clock_timestamp()
    WHERE delivery_id = v_delivery.id AND outcome = 'pendente' AND expires_at <= clock_timestamp();
  SELECT * INTO v_offer FROM public.dispatch_attempts
    WHERE delivery_id = v_delivery.id AND outcome = 'pendente' FOR UPDATE;
  IF FOUND THEN
    IF v_offer.driver_id IS DISTINCT FROM p_driver_id THEN RAISE EXCEPTION 'Já existe uma oferta ativa'; END IF;
    UPDATE public.dispatch_attempts SET expires_at = greatest(expires_at, v_until) WHERE id = v_offer.id;
  ELSE
    INSERT INTO public.dispatch_attempts
      (delivery_id, order_id, fleet_id, driver_id, attempt_number, offered_at, expires_at, drivers_notified)
    VALUES (v_delivery.id, v_order.id, v_driver.fleet_id, v_driver.id,
      (SELECT coalesce(max(a.attempt_number), 0) + 1 FROM public.dispatch_attempts a WHERE a.delivery_id = v_delivery.id),
      clock_timestamp(), v_until, 1);
    INSERT INTO public.notifications (user_id, type, title, body, link)
    VALUES (v_driver.user_id, 'nova_entrega', 'Nova oferta de entrega',
            'Abre o iTudoo para ver e aceitar a entrega antes do prazo.', '/painel-motorista');
  END IF;
  v_phone := regexp_replace(v_driver.phone, '[^0-9]', '', 'g');
  IF ltrim(v_driver.phone) LIKE '+%' THEN v_phone := '+' || v_phone; END IF;
  RETURN jsonb_build_object('phone', v_phone, 'expires_at', v_until);
END;
$$;

REVOKE ALL ON FUNCTION public.restaurant_callback_candidate(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_driver_restaurant_callback(boolean),
  public.get_driver_restaurant_callback(), public.get_restaurant_driver_callbacks(uuid),
  public.prepare_restaurant_driver_callback(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_driver_restaurant_callback(boolean),
  public.get_driver_restaurant_callback(), public.get_restaurant_driver_callbacks(uuid),
  public.prepare_restaurant_driver_callback(uuid, uuid)
  TO authenticated;
