-- Integrated fleet pickup, pricing, dispatch, tracking and setup. No pilot is enabled by this migration.
-- Checkout preparation for a single dedicated fleet. No fleet is seeded or enabled.
-- No change to existing orders, offers, tracking, or the current delivery tariff.
CREATE TABLE public.fleet_ops_settings (
  fleet_id uuid PRIMARY KEY REFERENCES public.fleets(id) ON DELETE CASCADE,
  route_checkout_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.fleet_ops_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fleet_ops_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.fleet_ops_settings TO service_role;
CREATE UNIQUE INDEX fleet_ops_one_active_checkout
ON public.fleet_ops_settings ((true)) WHERE route_checkout_enabled;
CREATE SCHEMA IF NOT EXISTS private;

-- One server-side lookup against the existing fleet matrix. Caller must either
-- own this fleet (for its private setup preview) or be using the enabled pilot.
CREATE FUNCTION private.fleet_ops_route_quote(p_fleet uuid, p_origin text, p_destination text)
RETURNS TABLE(fleet_id uuid, origin_bairro text, destination_bairro text, price_cfa integer)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT f.id, origin.name, destination.name, price.price_cfa
  FROM public.fleets f
  JOIN public.fleet_route_prices price ON price.fleet_id=f.id
  JOIN public.fleet_route_bairros origin
    ON origin.fleet_id=price.fleet_id AND origin.id=price.origin_bairro_id
  JOIN public.fleet_route_bairros destination
    ON destination.fleet_id=price.fleet_id AND destination.id=price.destination_bairro_id
  WHERE f.id=p_fleet AND f.is_active AND price.is_active
    AND origin.name_key=lower(btrim(p_origin))
    AND destination.name_key=lower(btrim(p_destination))
$$;
REVOKE ALL ON FUNCTION private.fleet_ops_route_quote(uuid,text,text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.get_fleet_ops_route_quote(p_fleet uuid, p_origin text, p_destination text)
RETURNS TABLE(fleet_id uuid, origin_bairro text, destination_bairro text, price_cfa integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := (SELECT auth.uid());
  target uuid := p_fleet;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Sessão necessária.' USING ERRCODE='42501'; END IF;
  IF length(btrim(coalesce(p_origin,''))) NOT BETWEEN 2 AND 60
     OR length(btrim(coalesce(p_destination,''))) NOT BETWEEN 2 AND 60 THEN
    RAISE EXCEPTION 'Indica os bairros de recolha e entrega.' USING ERRCODE='22023';
  END IF;
  IF target IS NULL THEN
    SELECT x.fleet_id INTO target FROM public.fleet_ops_settings x WHERE x.route_checkout_enabled;
  END IF;
  IF target IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.fleets f WHERE f.id=target AND f.is_active AND
      (f.owner_user_id=actor OR EXISTS (
        SELECT 1 FROM public.fleet_ops_settings x WHERE x.fleet_id=f.id AND x.route_checkout_enabled
      ))
  ) THEN RETURN; END IF;
  RETURN QUERY SELECT q.fleet_id,q.origin_bairro,q.destination_bairro,q.price_cfa
    FROM private.fleet_ops_route_quote(target,p_origin,p_destination) q;
END;
$$;
REVOKE ALL ON FUNCTION public.get_fleet_ops_route_quote(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_fleet_ops_route_quote(uuid,text,text) TO authenticated;


-- Optional targeting on the existing queue. NULL keeps the existing dispatch behavior.
ALTER TABLE public.deliveries
  ADD COLUMN dispatch_scope_fleet_id uuid REFERENCES public.fleets(id) ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION public.dispatch_offer_next(p_delivery uuid, p_lat double precision, p_lng double precision, p_bairro text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_scope_fleet uuid;
  v_candidates jsonb;
  v_points jsonb;
  v_times jsonb;
  v_driver public.drivers%ROWTYPE;
  v_candidate record;
BEGIN
  SELECT d.dispatch_scope_fleet_id INTO v_scope_fleet FROM public.deliveries d WHERE d.id=p_delivery;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT jsonb_agg(to_jsonb(c) ORDER BY c.km, c.last_job NULLS FIRST, c.id),
         jsonb_agg(jsonb_build_array(c.current_lng, c.current_lat)
           ORDER BY c.km, c.last_job NULLS FIRST, c.id)
  INTO v_candidates, v_points
  FROM (
    SELECT dr.id, dr.current_lng, dr.current_lat,
           (SELECT max(d.accepted_at) FROM public.deliveries d WHERE d.driver_id = dr.id) AS last_job,
           CASE WHEN p_lat IS NOT NULL AND p_lng IS NOT NULL THEN
             6371 * acos(least(1.0, greatest(-1.0,
               sin(radians(p_lat)) * sin(radians(dr.current_lat)) +
               cos(radians(p_lat)) * cos(radians(dr.current_lat)) *
               cos(radians(p_lng - dr.current_lng)))))
           END AS km
    FROM public.drivers dr
    WHERE (v_scope_fleet IS NULL OR dr.fleet_id=v_scope_fleet)
      AND public.dispatch_driver_eligible(dr.id, p_bairro)
      AND NOT EXISTS (
        SELECT 1 FROM public.dispatch_attempts a
        WHERE a.driver_id = dr.id
          AND (a.outcome = 'pendente' OR (
            a.delivery_id = p_delivery AND a.outcome IN ('recusada', 'expirada')
            AND a.resolved_at > greatest(statement_timestamp() - interval '5 minutes',
              (SELECT d.dispatch_retried_at FROM public.deliveries d WHERE d.id = p_delivery))
          ))
      )
    ORDER BY km, last_job NULLS FIRST, dr.id
    LIMIT 12
  ) c;

  IF v_candidates IS NULL THEN RETURN; END IF;
  IF p_lat IS NOT NULL AND p_lng IS NOT NULL AND jsonb_array_length(v_candidates) > 1 THEN
    v_times := public.dispatch_pickup_times(v_points || jsonb_build_array(jsonb_build_array(p_lng, p_lat)));
  END IF;

  -- Até 30 segundos acima do melhor tempo conta como empate.
  FOR v_candidate IN
    WITH scores AS (
      SELECT (item->>'id')::uuid AS id, (item->>'last_job')::timestamptz AS last_job,
             (v_times -> ((ordinality - 1)::integer) ->> 0)::double precision AS eta,
             (item->>'km')::double precision AS km
      FROM jsonb_array_elements(v_candidates) WITH ORDINALITY AS c(item, ordinality)
    ), ranked AS (
      SELECT *, min(eta) OVER () AS best_eta, min(km) OVER () AS best_km FROM scores
    )
    SELECT id FROM ranked
    ORDER BY CASE
       WHEN best_eta IS NOT NULL THEN
         CASE WHEN eta <= best_eta + 30 THEN 0 ELSE eta END
       WHEN km <= best_km + 0.15 THEN 0 ELSE km
    END NULLS LAST, last_job NULLS FIRST, id
  LOOP
    SELECT * INTO v_driver FROM public.drivers
    WHERE id = v_candidate.id FOR UPDATE SKIP LOCKED;
    IF NOT FOUND OR (v_scope_fleet IS NOT NULL AND v_driver.fleet_id IS DISTINCT FROM v_scope_fleet)
       OR NOT public.dispatch_driver_eligible(v_driver.id, p_bairro) THEN CONTINUE; END IF;

    INSERT INTO public.dispatch_attempts (
      delivery_id, order_id, fleet_id, driver_id, attempt_number, offered_at,
      expires_at, drivers_notified
    )
    SELECT d.id, d.order_id, v_driver.fleet_id, v_driver.id,
           (SELECT coalesce(max(a.attempt_number), 0) + 1 FROM public.dispatch_attempts a WHERE a.delivery_id = d.id),
           clock_timestamp(), clock_timestamp() + interval '10 minutes', 1
    FROM public.deliveries d
    WHERE d.id = p_delivery AND d.status = 'pendente' AND d.driver_id IS NULL
      AND (d.dispatch_scope_fleet_id IS NULL OR v_driver.fleet_id=d.dispatch_scope_fleet_id)
    ON CONFLICT DO NOTHING;

    IF FOUND THEN
      INSERT INTO public.notifications (user_id, type, title, body, link)
      VALUES (v_driver.user_id, 'nova_entrega', 'Nova oferta de entrega',
              'Tens 10 minutos para responder à oferta.', '/painel-motorista');
      RETURN;
    END IF;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.accept_delivery(p_delivery_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_driver public.drivers%ROWTYPE;
  v_delivery public.deliveries%ROWTYPE;
  v_order public.orders%ROWTYPE;
BEGIN
  -- A ordem dos bloqueios acompanha a atualização de estado do pedido.
  SELECT o.* INTO v_order FROM public.orders o
  JOIN public.deliveries d ON d.order_id = o.id
  WHERE d.id = p_delivery_id
    AND EXISTS (
      SELECT 1 FROM public.dispatch_attempts a
      JOIN public.drivers dr ON dr.id = a.driver_id
      WHERE a.delivery_id = d.id AND a.outcome = 'pendente'
        AND a.expires_at > clock_timestamp() AND dr.user_id = (SELECT auth.uid())
    )
  FOR UPDATE OF o;
  IF NOT FOUND THEN RAISE EXCEPTION 'Oferta expirada ou indisponível'; END IF;

  SELECT * INTO v_delivery FROM public.deliveries WHERE id = p_delivery_id FOR UPDATE;
  SELECT * INTO v_driver FROM public.drivers WHERE user_id = (SELECT auth.uid()) FOR UPDATE;

  IF v_delivery.status <> 'pendente' OR v_delivery.driver_id IS NOT NULL
    OR v_order.status NOT IN ('pendente', 'pronto', 'aguardando_motorista')
    OR (v_delivery.dispatch_scope_fleet_id IS NOT NULL
        AND v_driver.fleet_id IS DISTINCT FROM v_delivery.dispatch_scope_fleet_id)
    OR NOT public.dispatch_driver_can_keep_offer(v_driver.id)
  THEN RAISE EXCEPTION 'Entrega indisponível'; END IF;

  UPDATE public.dispatch_attempts SET outcome = 'aceite', resolved_at = clock_timestamp()
  WHERE delivery_id = p_delivery_id AND driver_id = v_driver.id
    AND outcome = 'pendente' AND expires_at > clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'Oferta expirada ou indisponível'; END IF;

  UPDATE public.deliveries
  SET driver_id = v_driver.id, fleet_id = v_driver.fleet_id, status = 'aceite',
      accepted_at = clock_timestamp(), updated_at = now()
  WHERE id = p_delivery_id;

  UPDATE public.orders
  SET fleet_id = v_driver.fleet_id, status = 'motorista_encontrado', updated_at = now()
  WHERE id = v_order.id;

  INSERT INTO public.order_status_history (order_id, status, note)
  VALUES (v_order.id, 'motorista_encontrado', 'Motorista aceitou a entrega');
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_available_deliveries()
 RETURNS TABLE(id uuid, order_id uuid, restaurant_name text, restaurant_address text, customer_address text, distance_km double precision, delivery_fee numeric, order_total numeric, items jsonb, payment_method text, payment_status text, created_at timestamp with time zone, restaurant_lat double precision, restaurant_lng double precision, voice_note_url text, pickup_voice_note_url text, offer_expires_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT d.id, d.order_id, coalesce(p.name, 'Ponto de recolha'), d.restaurant_address,
         d.customer_address, coalesce(o.delivery_distance_m::double precision / 1000, d.distance_km), d.delivery_fee, o.total, o.items,
         coalesce(o.payment_method, 'entrega'), coalesce(o.payment_status, 'pendente'),
         d.created_at, d.restaurant_lat, d.restaurant_lng, o.voice_note_url, o.pickup_voice_note_url,
         a.expires_at
  FROM public.dispatch_attempts a
  JOIN public.drivers dr ON dr.id = a.driver_id
  JOIN public.deliveries d ON d.id = a.delivery_id
  JOIN public.orders o ON o.id = d.order_id
  LEFT JOIN public.profiles p ON p.id = o.business_id
  WHERE dr.user_id = (SELECT auth.uid())
    AND d.status = 'pendente' AND d.driver_id IS NULL
    AND o.status IN ('pendente', 'pronto', 'aguardando_motorista')
    AND a.outcome = 'pendente' AND a.expires_at > statement_timestamp()
    AND (d.dispatch_scope_fleet_id IS NULL OR dr.fleet_id=d.dispatch_scope_fleet_id)
    AND public.dispatch_driver_can_keep_offer(dr.id);
$function$;


-- Existing send and dedicated fleet pickup use the same creation transaction.
ALTER TABLE public.orders
  ADD COLUMN pickup_business_name text,
  ADD COLUMN fleet_registered_by uuid,
  ADD COLUMN fleet_request_key uuid;
CREATE UNIQUE INDEX orders_fleet_request_once ON public.orders (fleet_registered_by,fleet_request_key)
  WHERE fleet_request_key IS NOT NULL;
CREATE TABLE private.fleet_ops_claims (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
ALTER TABLE private.fleet_ops_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.fleet_ops_claims FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION private.create_send_order_shared(p_send_item_type text, p_description text, p_pickup_address text, p_bairro text, p_address text, p_customer_name text, p_customer_phone text, p_pickup_bairro text, p_pickup_voice_note_url text, p_voice_note_url text, p_pickup_lat double precision, p_pickup_lng double precision, p_customer_lat double precision, p_customer_lng double precision, p_payment_method text, p_delivery_quote_id uuid, p_scope_fleet uuid, p_expected_fee_cfa integer, p_pickup_business_name text, p_actor_is_fleet boolean, p_request_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_route_quote public.delivery_route_quotes%ROWTYPE;
  v_order_id     uuid;
  v_order_number integer;
  v_delivery_id  uuid;
  v_fleet_id     uuid;
  v_fleet_name   text;
  v_preco        numeric;
  v_distance     double precision;
  v_notificados  integer;
  v_repetido     uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sem sessao'; END IF;
  IF p_actor_is_fleet THEN
    IF p_request_key IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.fleets f WHERE f.id=p_scope_fleet AND f.owner_user_id=auth.uid() AND f.is_active
    ) THEN RAISE EXCEPTION 'Acesso reservado à frota.' USING ERRCODE='42501'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fleet-manual:'||auth.uid()::text||':'||p_request_key::text,0));
    SELECT o.id,o.order_number,o.delivery_fee INTO v_repetido,v_order_number,v_preco
    FROM public.orders o WHERE o.fleet_registered_by=auth.uid() AND o.fleet_request_key=p_request_key AND o.fleet_id=p_scope_fleet;
    IF FOUND THEN
      RETURN jsonb_build_object('order_id',v_repetido,'order_number',v_order_number,'delivery_fee',v_preco,'repetido',true);
    END IF;
  END IF;


  IF p_send_item_type IS NULL OR p_send_item_type NOT IN ('documento','objeto','outro') THEN
    RAISE EXCEPTION 'Diga o que vai enviar: documento, objeto ou outro';
  END IF;
  IF btrim(COALESCE(p_pickup_address,'')) = '' THEN
    RAISE EXCEPTION 'Falta dizer onde recolher';
  END IF;
  IF btrim(COALESCE(p_address,'')) = '' THEN
    RAISE EXCEPTION 'Falta dizer onde entregar';
  END IF;
  IF btrim(COALESCE(p_bairro,'')) = '' THEN
    RAISE EXCEPTION 'Falta o bairro de destino';
  END IF;
  IF btrim(COALESCE(p_customer_phone,'')) = '' THEN
    RAISE EXCEPTION 'Telefone obrigatorio: o motorista precisa de ligar';
  END IF;
  -- Ver o comentario acima: um envio nao tem parceiro com merchant_code.
  IF COALESCE(p_payment_method,'entrega') <> 'entrega' THEN
    RAISE EXCEPTION 'Um envio paga-se ao motorista na entrega';
  END IF;

  -- As duas vozes tem de ser do proprio cliente (ver create_order).
  PERFORM public.assert_nota_voz_do_proprio(p_pickup_voice_note_url);
  PERFORM public.assert_nota_voz_do_proprio(p_voice_note_url);

  IF p_scope_fleet IS NOT NULL THEN
    IF p_delivery_quote_id IS NOT NULL OR p_expected_fee_cfa IS NULL
       OR length(btrim(coalesce(p_pickup_business_name,''))) NOT BETWEEN 2 AND 150 THEN
      RAISE EXCEPTION 'Confirma o restaurante e o preço da recolha.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.fleet_ops_settings s WHERE s.fleet_id=p_scope_fleet AND s.route_checkout_enabled) THEN
      RAISE EXCEPTION 'A recolha nesta frota ainda não está disponível.';
    END IF;
    SELECT f.id,f.name,q.price_cfa INTO v_fleet_id,v_fleet_name,v_preco
    FROM private.fleet_ops_route_quote(p_scope_fleet,p_pickup_bairro,p_bairro) q
    JOIN public.fleets f ON f.id=q.fleet_id;
    IF v_fleet_id IS NULL THEN RAISE EXCEPTION 'Este trajeto ainda não tem preço.'; END IF;
    IF v_preco IS DISTINCT FROM p_expected_fee_cfa::numeric THEN
      RAISE EXCEPTION 'O preço mudou. Revê o novo valor antes de confirmar.';
    END IF;
    IF p_pickup_lat IS NULL OR p_pickup_lng IS NULL OR p_customer_lat IS NULL OR p_customer_lng IS NULL
       OR p_pickup_lat NOT BETWEEN -90 AND 90 OR p_customer_lat NOT BETWEEN -90 AND 90
       OR p_pickup_lng NOT BETWEEN -180 AND 180 OR p_customer_lng NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'Marca no mapa a recolha e a entrega.';
    END IF;
  ELSIF p_delivery_quote_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.delivery_tariff WHERE singleton AND pricing_mode = 'road') THEN
    v_route_quote := public.consume_delivery_road_quote(p_delivery_quote_id, NULL, p_bairro, p_pickup_lat, p_pickup_lng, p_customer_lat, p_customer_lng);
    v_preco := v_route_quote.fee;
  ELSE
    SELECT gp.fleet_id, gp.fleet_name, gp.preco
  INTO v_fleet_id, v_fleet_name, v_preco
  FROM public.get_delivery_price(p_bairro) gp;
  END IF;

  IF v_fleet_id IS NULL AND NOT (p_delivery_quote_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.delivery_tariff WHERE singleton AND pricing_mode = 'road')) THEN
    RAISE EXCEPTION 'Ainda nao ha nenhuma frota a entregar em "%". Tente outro bairro.', p_bairro;
  END IF;

  SELECT o.id INTO v_repetido
  FROM public.orders o
  WHERE NOT p_actor_is_fleet AND o.kind = 'envio'
    AND o.customer_id = auth.uid()
    AND o.pickup_business_name IS NOT DISTINCT FROM nullif(btrim(p_pickup_business_name),'')
    AND (p_scope_fleet IS NULL OR o.fleet_id=p_scope_fleet)
    AND o.status = 'aguardando_motorista'
    AND btrim(COALESCE(o.pickup_address,'')) = btrim(p_pickup_address)
    AND btrim(COALESCE(o.address,''))        = btrim(p_address)
    AND o.created_at > now() - interval '90 seconds'
  LIMIT 1;

  IF v_route_quote.id IS NULL AND v_repetido IS NOT NULL THEN
    SELECT o.order_number, o.delivery_fee INTO v_order_number, v_preco
    FROM public.orders o WHERE o.id = v_repetido;
    RETURN jsonb_build_object(
      'order_id', v_repetido, 'order_number', v_order_number,
      'delivery_fee', v_preco, 'fleet_name', v_fleet_name,
      'repetido', true);
  END IF;

  IF v_route_quote.id IS NOT NULL THEN v_distance := v_route_quote.meters / 1000;
  ELSIF p_pickup_lat IS NOT NULL AND p_pickup_lng IS NOT NULL
     AND p_customer_lat IS NOT NULL AND p_customer_lng IS NOT NULL THEN
    v_distance := 6371 * acos(
      LEAST(1.0, GREATEST(-1.0,
        cos(radians(p_pickup_lat)) * cos(radians(p_customer_lat)) *
        cos(radians(p_customer_lng) - radians(p_pickup_lng)) +
        sin(radians(p_pickup_lat)) * sin(radians(p_customer_lat))
      )));
  ELSE
    v_distance := NULL;
  END IF;

  INSERT INTO public.orders (
    kind, business_id, customer_id, customer_name, customer_phone,
    items, total, status, consumption_option,
    address, bairro, customer_lat, customer_lng, voice_note_url,
    pickup_address, pickup_bairro, pickup_lat, pickup_lng, pickup_voice_note_url,
    send_item_type, notes, payment_method, payment_status, pickup_business_name, fleet_registered_by, fleet_request_key,
    fleet_id, delivery_fee, delivery_quote_id, delivery_distance_m, delivery_first_km_cfa, delivery_extra_km_cfa, delivery_code, source
  ) VALUES (
    'envio', NULL, CASE WHEN NOT p_actor_is_fleet THEN auth.uid() END, btrim(p_customer_name), btrim(p_customer_phone),
    '[]'::jsonb, 0, 'aguardando_motorista', 'entrega',
    btrim(p_address), btrim(p_bairro), p_customer_lat, p_customer_lng, NULLIF(btrim(COALESCE(p_voice_note_url, '')), ''),
    btrim(p_pickup_address), NULLIF(btrim(COALESCE(p_pickup_bairro,'')),''),
    p_pickup_lat, p_pickup_lng, NULLIF(btrim(COALESCE(p_pickup_voice_note_url, '')), ''),
    p_send_item_type, NULLIF(btrim(COALESCE(p_description,'')),''),
    'entrega', 'pendente', NULLIF(btrim(COALESCE(p_pickup_business_name,'')),''), CASE WHEN p_actor_is_fleet THEN auth.uid() END, p_request_key,
    v_fleet_id, v_preco, v_route_quote.id, v_route_quote.meters, v_route_quote.first_km_cfa, v_route_quote.extra_km_cfa,
    lpad((floor(random() * 1000000))::text, 6, '0'), CASE WHEN p_actor_is_fleet THEN 'manual' ELSE 'app' END
  ) RETURNING id, order_number INTO v_order_id, v_order_number;

  INSERT INTO public.deliveries (
    order_id, status, fleet_id, dispatch_scope_fleet_id, delivery_fee,
    restaurant_lat, restaurant_lng, restaurant_address,
    customer_lat, customer_lng, customer_address, distance_km
  ) VALUES (
    v_order_id, 'pendente', v_fleet_id, p_scope_fleet, v_preco,
    p_pickup_lat, p_pickup_lng, btrim(p_pickup_address),
    p_customer_lat, p_customer_lng, btrim(p_address),
    CASE WHEN v_distance IS NULL THEN NULL ELSE round(v_distance::numeric, 2) END
  ) RETURNING id INTO v_delivery_id;

  v_notificados := 0;

  INSERT INTO public.order_status_history (order_id, status, note, created_by)
  VALUES (v_order_id, 'aguardando_motorista',
          '[Envio criado pelo cliente e colocado em fila]',
          auth.uid());

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'delivery_id', v_delivery_id,
    'delivery_fee', v_preco,
    'fleet_name', v_fleet_name,
    'motoristas_notificados', v_notificados,
    'repetido', false
  );
END;
$function$;
REVOKE ALL ON FUNCTION private.create_send_order_shared(text,text,text,text,text,text,text,text,text,text,double precision,double precision,double precision,double precision,text,uuid,uuid,integer,text,boolean,uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.create_send_order(p_send_item_type text, p_description text, p_pickup_address text, p_bairro text, p_address text, p_customer_name text, p_customer_phone text, p_pickup_bairro text DEFAULT NULL::text, p_pickup_voice_note_url text DEFAULT NULL::text, p_voice_note_url text DEFAULT NULL::text, p_pickup_lat double precision DEFAULT NULL::double precision, p_pickup_lng double precision DEFAULT NULL::double precision, p_customer_lat double precision DEFAULT NULL::double precision, p_customer_lng double precision DEFAULT NULL::double precision, p_payment_method text DEFAULT 'entrega'::text, p_delivery_quote_id uuid DEFAULT NULL::uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT private.create_send_order_shared(p_send_item_type,p_description,p_pickup_address,p_bairro,p_address,p_customer_name,p_customer_phone,p_pickup_bairro,p_pickup_voice_note_url,p_voice_note_url,p_pickup_lat,p_pickup_lng,p_customer_lat,p_customer_lng,p_payment_method,p_delivery_quote_id,NULL,NULL,NULL,false,NULL)
$$;
CREATE FUNCTION public.create_fleet_ops_pickup(p_fleet uuid,p_expected_fee integer,p_pickup_business_name text,
  p_pickup_bairro text,p_pickup_address text,p_bairro text,p_address text,p_customer_name text,p_customer_phone text,
  p_pickup_lat double precision,p_pickup_lng double precision,p_customer_lat double precision,p_customer_lng double precision,
  p_description text DEFAULT NULL,p_pickup_voice_note_url text DEFAULT NULL,p_voice_note_url text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_fleet IS NULL THEN RAISE EXCEPTION 'Escolhe a frota.' USING ERRCODE='22023'; END IF;
  RETURN private.create_send_order_shared('outro',p_description,p_pickup_address,p_bairro,p_address,p_customer_name,p_customer_phone,
    p_pickup_bairro,p_pickup_voice_note_url,p_voice_note_url,p_pickup_lat,p_pickup_lng,p_customer_lat,p_customer_lng,'entrega',NULL,p_fleet,p_expected_fee,p_pickup_business_name,false,NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.create_fleet_ops_pickup(uuid,integer,text,text,text,text,text,text,text,double precision,double precision,double precision,double precision,text,text,text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_fleet_ops_pickup(uuid,integer,text,text,text,text,text,text,text,double precision,double precision,double precision,double precision,text,text,text)
TO authenticated;

-- Expose only the participating fleet's display name and ID to signed-in customers.
CREATE FUNCTION public.get_fleet_ops_pickup_fleet()
RETURNS TABLE(id uuid, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT f.id,f.name FROM public.fleet_ops_settings s
  JOIN public.fleets f ON f.id=s.fleet_id
  WHERE (SELECT auth.uid()) IS NOT NULL AND s.route_checkout_enabled AND f.is_active
$$;
REVOKE ALL ON FUNCTION public.get_fleet_ops_pickup_fleet() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_fleet_ops_pickup_fleet() TO authenticated;


CREATE FUNCTION public.create_fleet_ops_manual_pickup(p_fleet uuid,p_expected_fee integer,p_pickup_business_name text,
  p_pickup_bairro text,p_pickup_address text,p_bairro text,p_address text,p_customer_name text,p_customer_phone text,
  p_pickup_lat double precision,p_pickup_lng double precision,p_customer_lat double precision,p_customer_lng double precision,
  p_request_key uuid,p_description text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; claim_token uuid; wanted_order uuid;
BEGIN
  IF p_fleet IS NULL THEN RAISE EXCEPTION 'Escolhe a frota.' USING ERRCODE='22023'; END IF;
  result:=private.create_send_order_shared('outro',p_description,p_pickup_address,p_bairro,p_address,p_customer_name,p_customer_phone,
    p_pickup_bairro,NULL,NULL,p_pickup_lat,p_pickup_lng,p_customer_lat,p_customer_lng,'entrega',NULL,p_fleet,p_expected_fee,p_pickup_business_name,true,p_request_key);
  wanted_order:=(result->>'order_id')::uuid;
  IF EXISTS(SELECT 1 FROM public.orders o WHERE o.id=wanted_order AND o.customer_id IS NOT NULL) THEN
    RETURN result;
  END IF;
  claim_token:=gen_random_uuid();
  INSERT INTO private.fleet_ops_claims(order_id,token_hash,expires_at)
  VALUES(wanted_order,sha256(convert_to(claim_token::text,'UTF8')),now()+interval '24 hours')
  ON CONFLICT(order_id) DO UPDATE SET token_hash=excluded.token_hash, expires_at=excluded.expires_at;
  RETURN result||jsonb_build_object('tracking_token',claim_token);
END
$$;
REVOKE ALL ON FUNCTION public.create_fleet_ops_manual_pickup(uuid,integer,text,text,text,text,text,text,text,double precision,double precision,double precision,double precision,uuid,text)
FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_fleet_ops_manual_pickup(uuid,integer,text,text,text,text,text,text,text,double precision,double precision,double precision,double precision,uuid,text)
TO authenticated;

CREATE FUNCTION public.claim_fleet_ops_pickup(p_token uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE claimed uuid; actor uuid:=(SELECT auth.uid());
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'É preciso entrar primeiro.' USING ERRCODE='42501'; END IF;
  SELECT o.id INTO claimed FROM public.orders o
  JOIN private.fleet_ops_claims c ON c.order_id=o.id
  WHERE c.token_hash=sha256(convert_to(p_token::text,'UTF8')) AND c.expires_at>now()
    AND o.customer_id IS NULL
  FOR UPDATE OF o,c;
  IF NOT FOUND THEN RAISE EXCEPTION 'Link inválido ou já usado.' USING ERRCODE='22023'; END IF;
  UPDATE public.orders SET customer_id=actor WHERE id=claimed AND customer_id IS NULL;
  DELETE FROM private.fleet_ops_claims WHERE order_id=claimed;
  RETURN claimed;
END
$$;
REVOKE ALL ON FUNCTION public.claim_fleet_ops_pickup(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_fleet_ops_pickup(uuid) TO authenticated;

CREATE FUNCTION public.list_fleet_ops_deliveries(p_fleet uuid)
RETURNS TABLE(id uuid, order_number integer, pickup text, destination text, status text, driver_name text, fee numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT d.id,o.order_number,o.pickup_address,o.address,d.status::text,dr.name,d.delivery_fee
  FROM public.deliveries d JOIN public.orders o ON o.id=d.order_id
  JOIN public.fleets f ON f.id=d.dispatch_scope_fleet_id
  LEFT JOIN public.drivers dr ON dr.id=d.driver_id
  WHERE f.id=p_fleet AND f.owner_user_id=(SELECT auth.uid())
  ORDER BY d.created_at DESC LIMIT 50
$$;
REVOKE ALL ON FUNCTION public.list_fleet_ops_deliveries(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_fleet_ops_deliveries(uuid) TO authenticated;

-- Finance and activation are scoped to the participating fleet.
-- Existing fleet and restaurant rates are left untouched unless this fleet is
-- explicitly activated by an iTudoo administrator.
ALTER TABLE public.fleet_ops_settings ADD COLUMN platform_commission_pct numeric(5,2) NOT NULL DEFAULT 3
  CHECK (platform_commission_pct BETWEEN 0 AND 100);

CREATE FUNCTION public.list_fleet_ops_pilot_admin()
RETURNS TABLE(fleet_id uuid, name text, route_count bigint, driver_count bigint, enabled boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.has_role((SELECT auth.uid()),'admin') THEN
    RAISE EXCEPTION 'Acesso reservado à administração.' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT f.id,f.name,
    (SELECT count(*) FROM public.fleet_route_prices p WHERE p.fleet_id=f.id AND p.is_active),
    (SELECT count(*) FROM public.drivers d WHERE d.fleet_id=f.id),
    coalesce(s.route_checkout_enabled,false)
  FROM public.fleets f LEFT JOIN public.fleet_ops_settings s ON s.fleet_id=f.id
  WHERE f.is_active ORDER BY f.name;
END
$$;
REVOKE ALL ON FUNCTION public.list_fleet_ops_pilot_admin() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_fleet_ops_pilot_admin() TO authenticated;

CREATE FUNCTION public.set_fleet_ops_pilot_admin(p_fleet uuid,p_enabled boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.has_role((SELECT auth.uid()),'admin') THEN
    RAISE EXCEPTION 'Acesso reservado à administração.' USING ERRCODE='42501';
  END IF;
  IF NOT p_enabled THEN
    UPDATE public.fleet_ops_settings SET route_checkout_enabled=false WHERE fleet_id=p_fleet;
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('fleet_ops_only_one_live'));
  IF EXISTS(SELECT 1 FROM public.fleet_ops_settings a WHERE a.route_checkout_enabled AND a.fleet_id<>p_fleet) THEN
    RAISE EXCEPTION 'Desativa o piloto anterior antes de ativar outra frota.';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.fleets f WHERE f.id=p_fleet AND f.is_active)
     OR NOT EXISTS(SELECT 1 FROM public.fleet_route_prices q WHERE q.fleet_id=p_fleet AND q.is_active)
     OR NOT EXISTS(SELECT 1 FROM public.drivers d WHERE d.fleet_id=p_fleet) THEN
    RAISE EXCEPTION 'É necessário ter frota ativa, um motorista registado e pelo menos um trajeto com preço.';
  END IF;
  INSERT INTO public.fleet_ops_settings(fleet_id,route_checkout_enabled,platform_commission_pct)
  VALUES(p_fleet,true,3)
  ON CONFLICT (fleet_id) DO UPDATE SET route_checkout_enabled=true;
END
$$;
REVOKE ALL ON FUNCTION public.set_fleet_ops_pilot_admin(uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_fleet_ops_pilot_admin(uuid,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.ledger_registar_conclusao(p_order_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_business_id  uuid;
  v_total        numeric;
  v_fleet_id     uuid;
  v_delivery_fee numeric;
  v_payment      text;
  v_delivery_id  uuid;
  v_driver_id    uuid;
  v_rate         numeric;
  v_fleet_rate   numeric;
  v_ciclo        smallint;
  v_tem_viva     boolean;
  v_source       text;
BEGIN
  SELECT o.business_id, COALESCE(o.total,0), o.fleet_id,
         COALESCE(o.delivery_fee,0), COALESCE(o.payment_method,'entrega'), COALESCE(o.source,'app')
  INTO v_business_id, v_total, v_fleet_id, v_delivery_fee, v_payment, v_source
  FROM public.orders o WHERE o.id = p_order_id;

  -- FASE 7.2: um ENVIO nao tem restaurante e tem de continuar -- o que ha
  -- para lancar e a comissao da frota (§26). So nao ha nada a fazer quando
  -- nao ha restaurante NEM frota (o que inclui o pedido inexistente).
  IF v_business_id IS NULL AND v_fleet_id IS NULL THEN RETURN; END IF;

  -- §73: ja' ha' entradas VIVAS para este pedido -- nao se escreve outra vez.
  -- E' isto que aguenta refresh, retry e push duplicado.
  SELECT EXISTS (
    SELECT 1 FROM public.ledger_entries e
    WHERE e.order_id = p_order_id
      AND e.reverses_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.ledger_entries r WHERE r.reverses_id = e.id)
  ) INTO v_tem_viva;

  IF v_tem_viva THEN RETURN; END IF;

  -- Sem entradas, ou com as anteriores todas revertidas: abre-se a volta
  -- seguinte. As linhas velhas ficam onde estao (§56).
  SELECT COALESCE(MAX(e.ciclo), 0) + 1 INTO v_ciclo
  FROM public.ledger_entries e
  WHERE e.order_id = p_order_id AND e.reverses_id IS NULL;

  SELECT d.id, d.driver_id INTO v_delivery_id, v_driver_id
  FROM public.deliveries d WHERE d.order_id = p_order_id;

  -- A taxa e' lida UMA vez, aqui, e fica gravada em cada linha. A partir deste
  -- momento mudar platform_settings nao toca nestas entradas (§84).
  SELECT COALESCE(NULLIF(value,'')::numeric, 5) INTO v_rate
  FROM public.platform_settings WHERE key = 'commission_rate';
  v_rate := COALESCE(v_rate, 5);
  -- Keep restaurant and other fleet rates unchanged. The pilot rate is
  -- frozen in each ledger entry and applies equally to app and manual orders.
  SELECT s.platform_commission_pct INTO v_fleet_rate
  FROM public.fleet_ops_settings s WHERE s.fleet_id=v_fleet_id;
  v_fleet_rate := COALESCE(v_fleet_rate, v_rate);

  -- 1. Comissao do restaurante sobre a comida (§25). `orders.total` e' SO' a
  -- comida -- a taxa de entrega vive em `delivery_fee` desde a Fase 3.
  -- Aplica a mesma comissão aos pedidos manuais e online.
  IF v_total > 0 THEN
    INSERT INTO public.ledger_entries (
      entry_type, account_kind, counterparty, business_id, order_id,
      delivery_id, amount, base_amount, rate, ciclo, note)
    VALUES ('comissao_restaurante','business','platform', v_business_id, p_order_id,
            v_delivery_id, ROUND(v_total * v_rate / 100, 0), v_total, v_rate, v_ciclo,
            'Comissao sobre a venda')
    ON CONFLICT (entry_type, order_id, ciclo) WHERE order_id IS NOT NULL AND reverses_id IS NULL DO NOTHING;
  END IF;

  -- 2. Comissao da frota sobre a taxa de entrega (§26).
  -- FASE 2.4 (corrigido 2026-09-16): a frota PAGA comissao tambem no pedido
  -- manual, quando ha entrega. O motorista fez trabalho real pelo despacho
  -- da plataforma (§26). Quem fica isento e so o restaurante (§25), acima.
  IF v_fleet_id IS NOT NULL AND v_delivery_fee > 0 THEN
    INSERT INTO public.ledger_entries (
      entry_type, account_kind, counterparty, fleet_id, driver_id, order_id,
      delivery_id, amount, base_amount, rate, ciclo, note)
    VALUES ('comissao_frota','fleet','platform', v_fleet_id, v_driver_id, p_order_id,
            v_delivery_id, ROUND(v_delivery_fee * v_fleet_rate / 100, 0), v_delivery_fee, v_fleet_rate, v_ciclo,
            'Comissao sobre a taxa de entrega')
    ON CONFLICT (entry_type, order_id, ciclo) WHERE order_id IS NOT NULL AND reverses_id IS NULL DO NOTHING;
  END IF;

  -- 3. Dinheiro na entrega (§28): o cliente paga ao MOTORISTA, que fica com a
  -- taxa e deve a comida ao restaurante. Sentido confirmado em 2026-09-10.
  IF v_payment = 'entrega' AND v_fleet_id IS NOT NULL AND v_total > 0 THEN
    INSERT INTO public.ledger_entries (
      entry_type, account_kind, counterparty, fleet_id, business_id, driver_id,
      order_id, delivery_id, amount, base_amount, ciclo, note)
    VALUES ('divida_comida','fleet','business', v_fleet_id, v_business_id, v_driver_id,
            p_order_id, v_delivery_id, v_total, v_total, v_ciclo,
            'Valor da comida recebido em dinheiro pelo motorista')
    ON CONFLICT (entry_type, order_id, ciclo) WHERE order_id IS NOT NULL AND reverses_id IS NULL DO NOTHING;

    INSERT INTO public.ledger_entries (
      entry_type, account_kind, counterparty, business_id, fleet_id, driver_id,
      order_id, delivery_id, amount, base_amount, ciclo, note)
    VALUES ('credito_comida','business','fleet', v_business_id, v_fleet_id, v_driver_id,
            p_order_id, v_delivery_id, -v_total, v_total, v_ciclo,
            'Valor da comida a receber da frota')
    ON CONFLICT (entry_type, order_id, ciclo) WHERE order_id IS NOT NULL AND reverses_id IS NULL DO NOTHING;
  END IF;

  -- 4. Pagamento online (decisao de 2026-09-15): o cliente paga ao
  -- RESTAURANTE, pelo merchant_code dele (§23). O restaurante ficou com a taxa
  -- de entrega, que e' da frota. Espelho do §28, papeis trocados.
  -- FASE 7.2: `v_business_id IS NOT NULL` porque este bloco escreve numa
  -- conta de RESTAURANTE. Num envio nao ha nenhum, e a linha batia no CHECK
  -- ledger_entries_conta_coerente ja depois de a entrega estar feita.
  IF v_payment = 'online' AND v_business_id IS NOT NULL
     AND v_fleet_id IS NOT NULL AND v_delivery_fee > 0 THEN
    INSERT INTO public.ledger_entries (
      entry_type, account_kind, counterparty, business_id, fleet_id, driver_id,
      order_id, delivery_id, amount, base_amount, ciclo, note)
    VALUES ('divida_entrega','business','fleet', v_business_id, v_fleet_id, v_driver_id,
            p_order_id, v_delivery_id, v_delivery_fee, v_delivery_fee, v_ciclo,
            'Taxa de entrega recebida do cliente, a entregar a frota')
    ON CONFLICT (entry_type, order_id, ciclo) WHERE order_id IS NOT NULL AND reverses_id IS NULL DO NOTHING;

    INSERT INTO public.ledger_entries (
      entry_type, account_kind, counterparty, fleet_id, business_id, driver_id,
      order_id, delivery_id, amount, base_amount, ciclo, note)
    VALUES ('credito_entrega','fleet','business', v_fleet_id, v_business_id, v_driver_id,
            p_order_id, v_delivery_id, -v_delivery_fee, v_delivery_fee, v_ciclo,
            'Taxa de entrega a receber do restaurante')
    ON CONFLICT (entry_type, order_id, ciclo) WHERE order_id IS NOT NULL AND reverses_id IS NULL DO NOTHING;
  END IF;
END;
$function$;
