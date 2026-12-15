-- Prepare the fleet's price table independently of activating it at checkout.
-- A fleet can add a local bairro without editing the shared checkout catalogue.
CREATE TABLE public.fleet_route_bairros (
  fleet_id uuid NOT NULL REFERENCES public.fleets(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  name_key text GENERATED ALWAYS AS (lower(btrim(name))) STORED,
  PRIMARY KEY (fleet_id, id),
  UNIQUE (fleet_id, name_key)
);
ALTER TABLE public.fleet_route_bairros ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fleet_route_bairros FROM PUBLIC, anon, authenticated;

CREATE TABLE public.fleet_route_prices (
  fleet_id uuid NOT NULL REFERENCES public.fleets(id) ON DELETE CASCADE,
  origin_bairro_id uuid NOT NULL,
  destination_bairro_id uuid NOT NULL,
  price_cfa integer NOT NULL CHECK (price_cfa BETWEEN 1 AND 999999),
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (fleet_id, origin_bairro_id, destination_bairro_id),
  FOREIGN KEY (fleet_id, origin_bairro_id) REFERENCES public.fleet_route_bairros(fleet_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (fleet_id, destination_bairro_id) REFERENCES public.fleet_route_bairros(fleet_id, id) ON DELETE RESTRICT
);
CREATE INDEX ON public.fleet_route_prices(fleet_id,destination_bairro_id);
ALTER TABLE public.fleet_route_prices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fleet_route_prices FROM PUBLIC, anon, authenticated;

CREATE SCHEMA IF NOT EXISTS private;
CREATE FUNCTION private.owned_active_fleet_for_routes() RETURNS uuid
LANGUAGE sql VOLATILE SET search_path = '' AS $$
  SELECT f.id FROM public.fleets f
  WHERE f.is_active AND f.owner_user_id = (SELECT auth.uid())
  FOR SHARE OF f;
$$;
REVOKE ALL ON FUNCTION private.owned_active_fleet_for_routes() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.resolve_fleet_route_bairro(p_fleet uuid, p_id uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT b.id INTO v_id FROM public.fleet_route_bairros b WHERE b.fleet_id = p_fleet AND b.id = p_id;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  INSERT INTO public.fleet_route_bairros(fleet_id,id,name)
  SELECT p_fleet,b.id,b.name FROM public.bairros b WHERE b.id = p_id
  ON CONFLICT (fleet_id,name_key) DO UPDATE SET name = public.fleet_route_bairros.name
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RAISE EXCEPTION 'Bairro não encontrado.' USING ERRCODE = '23503'; END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION private.resolve_fleet_route_bairro(uuid,uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.list_fleet_route_bairros() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_fleet uuid := private.owned_active_fleet_for_routes();
BEGIN
  IF v_fleet IS NULL THEN RAISE EXCEPTION 'Acesso reservado à frota.' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.name) FROM (
    SELECT f.id, f.name FROM public.fleet_route_bairros f WHERE f.fleet_id = v_fleet
    UNION ALL
    SELECT c.id, c.name FROM public.bairros c WHERE NOT EXISTS (
      SELECT 1 FROM public.fleet_route_bairros f
      WHERE f.fleet_id = v_fleet AND (f.id = c.id OR f.name_key = lower(btrim(c.name)))
    )
  ) b), '[]'::jsonb);
END;
$$;

CREATE FUNCTION public.list_fleet_shared_route_prices() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_fleet uuid := private.owned_active_fleet_for_routes();
BEGIN
  IF v_fleet IS NULL THEN
    RETURN jsonb_build_object('can_manage', false, 'routes', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object('can_manage', true, 'routes', coalesce((
    SELECT jsonb_agg(to_jsonb(r) - 'fleet_id' ORDER BY o.name, d.name)
    FROM public.fleet_route_prices r
    JOIN public.fleet_route_bairros o ON o.fleet_id = r.fleet_id AND o.id = r.origin_bairro_id
    JOIN public.fleet_route_bairros d ON d.fleet_id = r.fleet_id AND d.id = r.destination_bairro_id
    WHERE r.fleet_id = v_fleet
  ), '[]'::jsonb));
END;
$$;

CREATE FUNCTION public.save_fleet_shared_route_price(
  p_origin uuid, p_destination uuid, p_price integer, p_active boolean DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_fleet uuid := private.owned_active_fleet_for_routes();
BEGIN
  IF v_fleet IS NULL THEN
    RAISE EXCEPTION 'Só o responsável da frota pode alterar os seus preços.' USING ERRCODE = '42501';
  END IF;
  IF p_origin IS NULL OR p_destination IS NULL OR p_price IS NULL OR p_price NOT BETWEEN 1 AND 999999 THEN
    RAISE EXCEPTION 'Indica a origem, o destino e um valor válido em FCFA.' USING ERRCODE = '22023';
  END IF;
  -- Serialize same-fleet neighbourhood registration (including opposite directions).
  PERFORM pg_advisory_xact_lock(hashtextextended('fleet_routes:' || v_fleet::text,0));
  p_origin := private.resolve_fleet_route_bairro(v_fleet,p_origin);
  p_destination := private.resolve_fleet_route_bairro(v_fleet,p_destination);
  INSERT INTO public.fleet_route_prices AS r(fleet_id, origin_bairro_id, destination_bairro_id, price_cfa, is_active)
  VALUES (v_fleet, p_origin, p_destination, p_price, coalesce(p_active, true))
  ON CONFLICT (fleet_id, origin_bairro_id, destination_bairro_id) DO UPDATE
    SET price_cfa = excluded.price_cfa, is_active = coalesce(p_active, r.is_active), updated_at = now();
END;
$$;

CREATE FUNCTION public.set_fleet_shared_route_active(p_origin uuid, p_destination uuid, p_active boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_fleet uuid := private.owned_active_fleet_for_routes();
BEGIN
  IF v_fleet IS NULL THEN RAISE EXCEPTION 'Acesso reservado à frota.' USING ERRCODE = '42501'; END IF;
  UPDATE public.fleet_route_prices SET is_active = p_active, updated_at = now()
  WHERE fleet_id = v_fleet AND origin_bairro_id = p_origin AND destination_bairro_id = p_destination;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trajeto não encontrado.'; END IF;
END;
$$;

CREATE FUNCTION public.add_fleet_route_bairro(p_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_fleet uuid := private.owned_active_fleet_for_routes();
  v_name text := btrim(regexp_replace(p_name, '[[:space:]]+', ' ', 'g'));
  v_id uuid;
BEGIN
  IF v_fleet IS NULL THEN
    RAISE EXCEPTION 'Acesso reservado à frota.' USING ERRCODE = '42501';
  END IF;
  IF p_name IS NULL OR p_name ~ '[[:cntrl:]]' OR length(v_name) NOT BETWEEN 2 AND 60 THEN
    RAISE EXCEPTION 'Indica um nome de bairro válido.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('fleet_routes:' || v_fleet::text,0));
  SELECT b.id INTO v_id FROM public.fleet_route_bairros b
  WHERE b.fleet_id = v_fleet AND b.name_key = lower(v_name);
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  SELECT b.id INTO v_id FROM public.bairros b
  WHERE lower(btrim(b.name)) = lower(v_name) ORDER BY b.name, b.id LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN private.resolve_fleet_route_bairro(v_fleet,v_id); END IF;
  INSERT INTO public.fleet_route_bairros(fleet_id,name) VALUES (v_fleet,v_name) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.list_fleet_route_bairros(), public.list_fleet_shared_route_prices(),
  public.save_fleet_shared_route_price(uuid,uuid,integer,boolean),
  public.set_fleet_shared_route_active(uuid,uuid,boolean), public.add_fleet_route_bairro(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_fleet_route_bairros(), public.list_fleet_shared_route_prices(),
  public.save_fleet_shared_route_price(uuid,uuid,integer,boolean),
  public.set_fleet_shared_route_active(uuid,uuid,boolean), public.add_fleet_route_bairro(text)
  TO authenticated;
