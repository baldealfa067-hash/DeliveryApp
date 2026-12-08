CREATE TABLE public.fleet_delivery_coverage (
  fleet_id uuid PRIMARY KEY REFERENCES public.fleets(id) ON DELETE CASCADE,
  neighborhoods text[] NOT NULL CHECK (cardinality(neighborhoods) <= 120)
);

CREATE TABLE public.driver_delivery_coverage (
  driver_id uuid PRIMARY KEY REFERENCES public.drivers(id) ON DELETE CASCADE,
  neighborhoods text[] NOT NULL CHECK (cardinality(neighborhoods) <= 120)
);

INSERT INTO public.fleet_delivery_coverage (fleet_id, neighborhoods)
SELECT fleet_id, array_agg(DISTINCT btrim(bairro) ORDER BY btrim(bairro))
FROM public.fleet_zone_prices WHERE is_active AND nullif(btrim(bairro), '') IS NOT NULL
GROUP BY fleet_id;

INSERT INTO public.driver_delivery_coverage (driver_id, neighborhoods)
SELECT driver_id, array_agg(DISTINCT btrim(bairro) ORDER BY btrim(bairro))
FROM public.driver_zone_prices WHERE nullif(btrim(bairro), '') IS NOT NULL
GROUP BY driver_id;

ALTER TABLE public.fleet_delivery_coverage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.driver_delivery_coverage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fleet_delivery_coverage, public.driver_delivery_coverage FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.fleet_delivery_coverage, public.driver_delivery_coverage TO authenticated;
GRANT DELETE ON public.driver_delivery_coverage TO authenticated;

CREATE POLICY fleet_reads_delivery_coverage ON public.fleet_delivery_coverage FOR SELECT TO authenticated
USING (public.owns_fleet(fleet_id) OR public.is_driver_of_fleet(fleet_id));
CREATE POLICY fleet_owner_sets_delivery_coverage ON public.fleet_delivery_coverage FOR ALL TO authenticated
USING (public.owns_fleet(fleet_id)) WITH CHECK (public.owns_fleet(fleet_id));

CREATE POLICY driver_sets_own_delivery_coverage ON public.driver_delivery_coverage FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM public.drivers d WHERE d.id = driver_id AND d.user_id = (SELECT auth.uid())))
WITH CHECK (EXISTS (SELECT 1 FROM public.drivers d WHERE d.id = driver_id AND d.user_id = (SELECT auth.uid())));

CREATE OR REPLACE FUNCTION public.dispatch_driver_eligible(p_driver uuid, p_bairro text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.drivers dr
    LEFT JOIN public.driver_delivery_coverage dc ON dc.driver_id = dr.id
    LEFT JOIN public.fleets f ON f.id = dr.fleet_id
    LEFT JOIN public.fleet_delivery_coverage fc ON fc.fleet_id = f.id
    WHERE dr.id = p_driver AND dr.is_available
      AND (dr.fleet_id IS NULL OR f.is_active)
      AND dr.last_location_update > statement_timestamp() - interval '2 minutes'
      AND dr.current_lat BETWEEN -90 AND 90 AND dr.current_lng BETWEEN -180 AND 180
      AND NOT EXISTS (
        SELECT 1 FROM public.deliveries d
        WHERE d.driver_id = dr.id AND d.status IN ('aceite', 'recolhido', 'em_entrega')
      )
      AND nullif(btrim(p_bairro), '') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM unnest(coalesce(dc.neighborhoods, fc.neighborhoods)) AS zone(name)
        WHERE lower(btrim(zone.name)) = lower(btrim(p_bairro))
      )
  );
$$;
REVOKE ALL ON FUNCTION public.dispatch_driver_eligible(uuid, text) FROM PUBLIC, anon, authenticated;
