CREATE TABLE public.delivery_tariff (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  pricing_mode text NOT NULL DEFAULT 'neighborhood' CHECK (pricing_mode IN ('neighborhood', 'road')),
  first_km_cfa integer NOT NULL CHECK (first_km_cfa BETWEEN 1 AND 5000),
  extra_km_cfa integer NOT NULL CHECK (extra_km_cfa BETWEEN 0 AND 5000)
);
INSERT INTO public.delivery_tariff(first_km_cfa, extra_km_cfa) VALUES (500, 500);
ALTER TABLE public.delivery_tariff ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_tariff FROM PUBLIC, anon, authenticated;

CREATE TABLE public.delivery_route_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  business_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  bairro text NOT NULL,
  pickup_lat double precision NOT NULL,
  pickup_lng double precision NOT NULL,
  destination_lat double precision NOT NULL,
  destination_lng double precision NOT NULL,
  meters numeric NOT NULL CHECK (meters BETWEEN 0 AND 25000),
  first_km_cfa integer NOT NULL,
  extra_km_cfa integer NOT NULL,
  fee numeric NOT NULL CHECK (fee > 0),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX delivery_route_quotes_user_expiry ON public.delivery_route_quotes (user_id, expires_at);
ALTER TABLE public.delivery_route_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_route_quotes FROM PUBLIC, anon, authenticated;

CREATE TABLE public.delivery_tariff_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  changed_by uuid NOT NULL,
  previous_tariff jsonb NOT NULL,
  new_tariff jsonb NOT NULL
);
ALTER TABLE public.delivery_tariff_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_tariff_history FROM PUBLIC, anon, authenticated;

CREATE TABLE public.delivery_road_cache (
  pickup_lat double precision NOT NULL,
  pickup_lng double precision NOT NULL,
  destination_lat double precision NOT NULL,
  destination_lng double precision NOT NULL,
  meters numeric NOT NULL CHECK (meters BETWEEN 0 AND 25000),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (pickup_lat, pickup_lng, destination_lat, destination_lng)
);
CREATE TABLE public.delivery_quote_usage (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  minute_started_at timestamptz NOT NULL,
  requests integer NOT NULL
);
ALTER TABLE public.delivery_road_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_quote_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_road_cache, public.delivery_quote_usage FROM PUBLIC, anon, authenticated;

ALTER TABLE public.orders
  ADD COLUMN delivery_quote_id uuid,
  ADD COLUMN delivery_distance_m numeric CHECK (delivery_distance_m BETWEEN 0 AND 25000),
  ADD COLUMN delivery_first_km_cfa integer,
  ADD COLUMN delivery_extra_km_cfa integer,
  ADD CONSTRAINT orders_delivery_quote_complete CHECK (
    num_nonnulls(delivery_quote_id, delivery_distance_m, delivery_first_km_cfa, delivery_extra_km_cfa) IN (0, 4)
  );
CREATE UNIQUE INDEX orders_delivery_quote_once ON public.orders (delivery_quote_id)
WHERE delivery_quote_id IS NOT NULL;

CREATE FUNCTION public.calculate_delivery_road_fee(p_meters numeric, p_first_km_cfa integer, p_extra_km_cfa integer)
RETURNS numeric LANGUAGE sql IMMUTABLE STRICT SET search_path = ''
AS $$
  SELECT ceil((p_first_km_cfa + greatest(0, p_meters - 1000) * p_extra_km_cfa / 1000) / 50) * 50;
$$;

CREATE FUNCTION public.get_delivery_tariff()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT (to_jsonb(t) - 'singleton') || jsonb_build_object('enabled', pricing_mode = 'road')
  FROM public.delivery_tariff t WHERE singleton;
$$;

CREATE FUNCTION public.set_delivery_tariff(p_enabled boolean, p_first_km_cfa integer, p_extra_km_cfa integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_previous public.delivery_tariff%ROWTYPE;
  v_new public.delivery_tariff%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_role(auth.uid(), 'admin'), false) THEN
    RAISE EXCEPTION 'Apenas administradores' USING ERRCODE = '42501';
  END IF;
  IF p_enabled IS NULL OR p_first_km_cfa IS NULL OR p_extra_km_cfa IS NULL
    OR p_first_km_cfa NOT BETWEEN 1 AND 5000 OR p_extra_km_cfa NOT BETWEEN 0 AND 5000 THEN
    RAISE EXCEPTION 'Tarifa inválida' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO STRICT v_previous FROM public.delivery_tariff WHERE singleton FOR UPDATE;
  IF p_enabled AND NOT EXISTS (
    SELECT 1 FROM vault.decrypted_secrets WHERE name = 'ors_api_key' AND nullif(btrim(decrypted_secret), '') IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Configura o segredo ors_api_key no Vault do Supabase antes de ativar a tarifa.';
  END IF;
  UPDATE public.delivery_tariff
  SET pricing_mode = CASE WHEN p_enabled THEN 'road' ELSE 'neighborhood' END,
      first_km_cfa = p_first_km_cfa, extra_km_cfa = p_extra_km_cfa
  WHERE singleton
  RETURNING * INTO v_new;
  IF v_new IS DISTINCT FROM v_previous THEN
    INSERT INTO public.delivery_tariff_history(changed_by, previous_tariff, new_tariff)
    VALUES (auth.uid(), to_jsonb(v_previous) - 'singleton', to_jsonb(v_new) - 'singleton');
  END IF;
END;
$$;

CREATE FUNCTION public.quote_delivery_by_road(
  p_business_id uuid, p_bairro text, p_pickup_lat double precision, p_pickup_lng double precision,
  p_destination_lat double precision, p_destination_lng double precision
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_tariff public.delivery_tariff%ROWTYPE;
  v_quote public.delivery_route_quotes%ROWTYPE;
  v_key text;
  v_response extensions.http_response;
  v_feature jsonb;
  v_distance jsonb;
  v_meters numeric;
  v_requests integer;
  v_attempt integer;
  v_now timestamptz;
  v_pickup_lat double precision := p_pickup_lat;
  v_pickup_lng double precision := p_pickup_lng;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sem sessão' USING ERRCODE = '42501'; END IF;
  SELECT * INTO STRICT v_tariff FROM public.delivery_tariff WHERE singleton;
  IF v_tariff.pricing_mode <> 'road' THEN RAISE EXCEPTION 'Tarifa por distância inativa'; END IF;
  IF p_business_id IS NOT NULL THEN
    SELECT lat, lng INTO v_pickup_lat, v_pickup_lng FROM public.profiles WHERE id = p_business_id;
  END IF;
  IF nullif(btrim(p_bairro), '') IS NULL OR length(p_bairro) > 120 OR NOT coalesce(
    v_pickup_lat BETWEEN 11.65 AND 12.05 AND p_destination_lat BETWEEN 11.65 AND 12.05
    AND v_pickup_lng BETWEEN -15.85 AND -15.3 AND p_destination_lng BETWEEN -15.85 AND -15.3, false)
  THEN RAISE EXCEPTION 'Marca pontos válidos de recolha e destino.'; END IF;

  -- Reuse an unexpired quote for the exact same route and limit requests per account.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('delivery-route-quote:' || v_user::text, 0)) THEN
    RETURN jsonb_build_object('error', 'quote_busy');
  END IF;
  SELECT * INTO v_quote FROM public.delivery_route_quotes q
  WHERE q.user_id = v_user AND q.business_id IS NOT DISTINCT FROM p_business_id
    AND q.bairro = lower(btrim(p_bairro)) AND q.pickup_lat = v_pickup_lat AND q.pickup_lng = v_pickup_lng
    AND q.destination_lat = p_destination_lat AND q.destination_lng = p_destination_lng
    AND q.consumed_at IS NULL AND q.expires_at > clock_timestamp()
  ORDER BY q.expires_at DESC LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('quoteId', v_quote.id, 'preco', v_quote.fee, 'meters', v_quote.meters, 'expiresAt', v_quote.expires_at);
  END IF;
  v_now := clock_timestamp();
  INSERT INTO public.delivery_quote_usage AS u (user_id, minute_started_at, requests)
  VALUES (v_user, v_now, 1)
  ON CONFLICT (user_id) DO UPDATE
  SET requests = CASE WHEN u.minute_started_at + interval '1 minute' <= v_now THEN 1 ELSE u.requests + 1 END,
      minute_started_at = CASE WHEN u.minute_started_at + interval '1 minute' <= v_now THEN v_now ELSE u.minute_started_at END
  WHERE u.minute_started_at + interval '1 minute' <= v_now OR u.requests < 10
  RETURNING requests INTO v_requests;
  IF v_requests IS NULL THEN
    RETURN jsonb_build_object('error', 'quote_rate_limited');
  END IF;

  IF v_pickup_lat = p_destination_lat AND v_pickup_lng = p_destination_lng THEN
    v_meters := 0;
  ELSE
    -- Cache exact points to avoid changing the charge near a rounding boundary.
    SELECT c.meters INTO v_meters FROM public.delivery_road_cache c
    WHERE c.pickup_lat = v_pickup_lat AND c.pickup_lng = v_pickup_lng
      AND c.destination_lat = p_destination_lat AND c.destination_lng = p_destination_lng
      AND c.expires_at > v_now;

    IF v_meters IS NULL THEN
      SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets WHERE name = 'ors_api_key' LIMIT 1;
      IF nullif(btrim(v_key), '') IS NULL THEN
        RAISE LOG 'delivery_quote: routing key missing';
        RETURN jsonb_build_object('error', 'route_unavailable');
      END IF;
      PERFORM set_config('http.curlopt_timeout_ms', '3000', true);
      FOR v_attempt IN 1..2 LOOP
        BEGIN
          v_response := extensions.http(ROW(
            'POST', 'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson',
            ARRAY[ROW('Authorization', v_key)::extensions.http_header], 'application/json',
            jsonb_build_object('coordinates', jsonb_build_array(
              jsonb_build_array(v_pickup_lng, v_pickup_lat), jsonb_build_array(p_destination_lng, p_destination_lat)
            ), 'instructions', false)::text
          )::extensions.http_request);
          IF v_response.status = 200 THEN
            v_feature := v_response.content::jsonb #> '{features,0}';
            v_distance := v_feature #> '{properties,summary,distance}';
            IF v_feature #>> '{geometry,type}' IS NOT DISTINCT FROM 'LineString'
              AND jsonb_typeof(v_distance) = 'number' THEN
              v_meters := v_distance::text::numeric;
            END IF;
            EXIT;
          END IF;
          RAISE LOG 'delivery_quote: ORS HTTP % (attempt %)', v_response.status, v_attempt;
          EXIT WHEN v_response.status < 500 AND v_response.status <> 408;
        EXCEPTION WHEN OTHERS THEN
          -- Suppress provider messages because they may contain request details.
          RAISE LOG 'delivery_quote: ORS request failed (attempt %)', v_attempt;
        END;
      END LOOP;
      IF v_meters IS NULL OR v_meters < 0 THEN
        RAISE LOG 'delivery_quote: no valid road distance';
        RETURN jsonb_build_object('error', 'route_unavailable');
      END IF;
      IF v_meters > 25000 THEN
        RAISE LOG 'delivery_quote: route exceeds the delivery distance limit';
        RETURN jsonb_build_object('error', 'route_too_far');
      END IF;
      INSERT INTO public.delivery_road_cache VALUES (
        v_pickup_lat, v_pickup_lng, p_destination_lat, p_destination_lng, v_meters, clock_timestamp() + interval '3 hours'
      )
      ON CONFLICT (pickup_lat, pickup_lng, destination_lat, destination_lng)
      DO UPDATE SET meters = excluded.meters, expires_at = excluded.expires_at;
    END IF;
  END IF;

  INSERT INTO public.delivery_route_quotes(user_id, business_id, bairro, pickup_lat, pickup_lng, destination_lat, destination_lng,
    meters, first_km_cfa, extra_km_cfa, fee, expires_at)
  VALUES (v_user, p_business_id, lower(btrim(p_bairro)), v_pickup_lat, v_pickup_lng, p_destination_lat, p_destination_lng,
    v_meters, v_tariff.first_km_cfa, v_tariff.extra_km_cfa,
    public.calculate_delivery_road_fee(v_meters, v_tariff.first_km_cfa, v_tariff.extra_km_cfa),
    clock_timestamp() + interval '5 minutes')
  RETURNING * INTO v_quote;
  RETURN jsonb_build_object('quoteId', v_quote.id, 'preco', v_quote.fee, 'meters', v_quote.meters, 'expiresAt', v_quote.expires_at);
END;
$$;

CREATE FUNCTION public.consume_delivery_road_quote(
  p_quote_id uuid, p_business_id uuid, p_bairro text, p_pickup_lat double precision, p_pickup_lng double precision,
  p_destination_lat double precision, p_destination_lng double precision
)
RETURNS public.delivery_route_quotes LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_quote public.delivery_route_quotes%ROWTYPE;
  v_pickup_lat double precision := p_pickup_lat;
  v_pickup_lng double precision := p_pickup_lng;
BEGIN
  IF p_business_id IS NOT NULL THEN
    SELECT lat, lng INTO v_pickup_lat, v_pickup_lng FROM public.profiles WHERE id = p_business_id;
  END IF;
  UPDATE public.delivery_route_quotes q SET consumed_at = clock_timestamp()
  WHERE q.id = p_quote_id AND q.user_id = auth.uid() AND q.consumed_at IS NULL AND q.expires_at > clock_timestamp()
    AND q.business_id IS NOT DISTINCT FROM p_business_id AND q.bairro = lower(btrim(p_bairro))
    AND q.pickup_lat = v_pickup_lat AND q.pickup_lng = v_pickup_lng
    AND q.destination_lat = p_destination_lat AND q.destination_lng = p_destination_lng
  RETURNING q.* INTO v_quote;
  IF NOT FOUND THEN
    RAISE LOG 'delivery_quote: checkout rejected missing, expired, used, or mismatched quote';
    RAISE EXCEPTION 'Atualiza a taxa de entrega antes de confirmar.' USING ERRCODE = 'PT409';
  END IF;
  RETURN v_quote;
END;
$$;

REVOKE ALL ON FUNCTION public.get_delivery_tariff(), public.set_delivery_tariff(boolean,integer,integer),
  public.quote_delivery_by_road(uuid,text,double precision,double precision,double precision,double precision),
  public.consume_delivery_road_quote(uuid,uuid,text,double precision,double precision,double precision,double precision),
  public.calculate_delivery_road_fee(numeric,integer,integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_delivery_tariff() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_delivery_tariff(boolean,integer,integer),
  public.quote_delivery_by_road(uuid,text,double precision,double precision,double precision,double precision) TO authenticated;

-- Reuse the deployed checkout routines and their stock, payment and dispatch rules.
DO $$
DECLARE
  edit record;
  original text;
  changed text;
  pricing_tail constant text := 'FROM public.get_delivery_price(p_bairro) gp;';
  quote_condition constant text := 'p_delivery_quote_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.delivery_tariff WHERE singleton AND pricing_mode = ''road'')';
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    ('create_manual_order_internal(uuid,jsonb,text,text,text,text,text,text,text,boolean)', 'manual_internal',
      ', p_delivery_quote_id uuid DEFAULT NULL, p_customer_lat double precision DEFAULT NULL, p_customer_lng double precision DEFAULT NULL'),
    ('create_manual_order(uuid,jsonb,text,text,text,text,text,text,text,boolean,double precision,double precision)', 'manual',
      ', p_delivery_quote_id uuid DEFAULT NULL'),
    ('create_order(uuid,uuid,text,text,jsonb,numeric,text,text,text,text,double precision,double precision,text,text,text)', 'food',
      ', p_delivery_quote_id uuid DEFAULT NULL'),
    ('create_send_order(text,text,text,text,text,text,text,text,text,text,double precision,double precision,double precision,double precision,text)', 'send',
      ', p_delivery_quote_id uuid DEFAULT NULL')
  ) AS routines(signature, kind, extra_args)
  LOOP
    original := pg_get_functiondef(('public.' || edit.signature)::regprocedure);
    changed := original;
    IF edit.kind = 'manual' THEN
      changed := replace(changed, 'p_payment_method, p_concluir' || chr(10),
        'p_payment_method, p_concluir, p_delivery_quote_id, p_customer_lat, p_customer_lng' || chr(10));
    ELSIF edit.kind = 'food' THEN
      changed := replace(changed, 'IF p_consumption_option = ''entrega'' AND p_bairro IS NOT NULL THEN',
        'IF p_consumption_option = ''entrega'' AND (' || quote_condition || ') THEN
    v_route_quote := public.consume_delivery_road_quote(p_delivery_quote_id, p_business_id, p_bairro, NULL, NULL, p_customer_lat, p_customer_lng);
    v_delivery_fee := v_route_quote.fee;
  ELSIF p_consumption_option = ''entrega'' AND p_bairro IS NOT NULL THEN');
    ELSIF edit.kind = 'manual_internal' THEN
      changed := replace(changed, 'SELECT gp.fleet_id, gp.preco INTO v_fleet_id, v_delivery_fee',
        'IF ' || quote_condition || ' THEN
      v_route_quote := public.consume_delivery_road_quote(p_delivery_quote_id, p_business_id, p_bairro, NULL, NULL, p_customer_lat, p_customer_lng);
    v_delivery_fee := v_route_quote.fee;
    ELSE
      SELECT gp.fleet_id, gp.preco INTO v_fleet_id, v_delivery_fee');
      changed := replace(changed, 'IF v_fleet_id IS NULL THEN' || chr(10) ||
        '      RAISE EXCEPTION ''Nenhuma frota entrega em "%" de momento. Escolha outro bairro, ou lance o pedido para levar.'', btrim(p_bairro);' || chr(10) || '    END IF;',
        'IF v_fleet_id IS NULL THEN
        RAISE EXCEPTION ''Nenhuma frota entrega em "%" de momento.'', btrim(p_bairro);
      END IF;
    END IF;');
    ELSE
      changed := replace(changed, 'SELECT gp.fleet_id, gp.fleet_name, gp.preco',
        'IF ' || quote_condition || ' THEN
    v_route_quote := public.consume_delivery_road_quote(p_delivery_quote_id, NULL, p_bairro, p_pickup_lat, p_pickup_lng, p_customer_lat, p_customer_lng);
    v_preco := v_route_quote.fee;
  ELSE
    SELECT gp.fleet_id, gp.fleet_name, gp.preco');
      changed := replace(changed, pricing_tail, pricing_tail || chr(10) || '  END IF;');
      changed := replace(changed, 'IF v_fleet_id IS NULL THEN', 'IF v_fleet_id IS NULL AND NOT (' || quote_condition || ') THEN');
    END IF;
    IF edit.kind <> 'manual' THEN
      changed := replace(changed, 'DECLARE' || chr(10), 'DECLARE' || chr(10) ||
        '  v_route_quote public.delivery_route_quotes%ROWTYPE;' || chr(10));
      changed := replace(changed, 'fleet_id, delivery_fee' ||
        CASE WHEN edit.kind = 'send' THEN ', delivery_code, source' ELSE chr(10) END,
        'fleet_id, delivery_fee, delivery_quote_id, delivery_distance_m, delivery_first_km_cfa, delivery_extra_km_cfa' ||
        CASE WHEN edit.kind = 'send' THEN ', delivery_code, source' ELSE chr(10) END);
      IF edit.kind = 'send' THEN
        changed := replace(changed, 'v_fleet_id, v_preco,' || chr(10) || '    lpad',
          'v_fleet_id, v_preco, v_route_quote.id, v_route_quote.meters, v_route_quote.first_km_cfa, v_route_quote.extra_km_cfa,' || chr(10) || '    lpad');
        -- A new single-use quote cannot resolve to another order via the legacy address-only heuristic.
        changed := replace(changed, 'IF v_repetido IS NOT NULL THEN', 'IF v_route_quote.id IS NULL AND v_repetido IS NOT NULL THEN');
        changed := replace(changed, 'IF p_pickup_lat IS NOT NULL AND p_pickup_lng IS NOT NULL',
          'IF v_route_quote.id IS NOT NULL THEN v_distance := v_route_quote.meters / 1000;
  ELSIF p_pickup_lat IS NOT NULL AND p_pickup_lng IS NOT NULL');
      ELSE
        changed := replace(changed, 'v_fleet_id, v_delivery_fee' || chr(10),
          'v_fleet_id, v_delivery_fee, v_route_quote.id, v_route_quote.meters, v_route_quote.first_km_cfa, v_route_quote.extra_km_cfa' || chr(10));
      END IF;
      IF position('delivery_quote_id, delivery_distance_m' in changed) = 0
        OR position('v_route_quote.id, v_route_quote.meters' in changed) = 0
        OR position(':= public.consume_delivery_road_quote' in changed) = 0 THEN
        RAISE EXCEPTION 'Não foi possível gravar o retrato da tarifa em %', edit.signature;
      END IF;
    END IF;
    IF changed = original OR position('p_delivery_quote_id' in changed) = 0 THEN
      RAISE EXCEPTION 'Não foi possível integrar a tarifa em %', edit.signature;
    END IF;
    changed := replace(changed, ')' || chr(10) || ' RETURNS', edit.extra_args || ')' || chr(10) || ' RETURNS');
    EXECUTE 'DROP FUNCTION public.' || edit.signature;
    EXECUTE changed;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION
  public.create_manual_order_internal(uuid,jsonb,text,text,text,text,text,text,text,boolean,uuid,double precision,double precision),
  public.create_manual_order(uuid,jsonb,text,text,text,text,text,text,text,boolean,double precision,double precision,uuid),
  public.create_order(uuid,uuid,text,text,jsonb,numeric,text,text,text,text,double precision,double precision,text,text,text,uuid),
  public.create_send_order(text,text,text,text,text,text,text,text,text,text,double precision,double precision,double precision,double precision,text,uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.create_manual_order(uuid,jsonb,text,text,text,text,text,text,text,boolean,double precision,double precision,uuid),
  public.create_order(uuid,uuid,text,text,jsonb,numeric,text,text,text,text,double precision,double precision,text,text,text,uuid),
  public.create_send_order(text,text,text,text,text,text,text,text,text,text,double precision,double precision,double precision,double precision,text,uuid)
TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.create_manual_order_internal(uuid,jsonb,text,text,text,text,text,text,text,boolean,uuid,double precision,double precision)
TO service_role;


-- Use the billed road distance in the offer, with historical deliveries unchanged.
DO $$
DECLARE
  definition text := pg_get_functiondef('public.get_available_deliveries()'::regprocedure);
  updated_definition text;
BEGIN
  updated_definition := replace(definition, 'd.customer_address, d.distance_km, d.delivery_fee',
    'd.customer_address, coalesce(o.delivery_distance_m::double precision / 1000, d.distance_km), d.delivery_fee');
  IF updated_definition = definition THEN RAISE EXCEPTION 'Distância ausente nas ofertas'; END IF;
  EXECUTE updated_definition;
END;
$$;

SELECT cron.schedule('cleanup-delivery-route-quotes', '17 * * * *', $job$
  DELETE FROM public.delivery_route_quotes WHERE expires_at < clock_timestamp();
  DELETE FROM public.delivery_road_cache WHERE expires_at < clock_timestamp();
  DELETE FROM public.delivery_quote_usage WHERE minute_started_at < clock_timestamp() - interval '1 hour';
$job$);
