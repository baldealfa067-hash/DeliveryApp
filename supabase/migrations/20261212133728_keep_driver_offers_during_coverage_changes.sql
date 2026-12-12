CREATE FUNCTION public.dispatch_driver_can_keep_offer(p_driver uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.drivers dr
    LEFT JOIN public.fleets f ON f.id = dr.fleet_id
    WHERE dr.id = p_driver
      AND dr.is_available
      AND (dr.fleet_id IS NULL OR f.is_active)
      AND NOT EXISTS (
        SELECT 1 FROM public.deliveries d
        WHERE d.driver_id = dr.id AND d.status IN ('aceite', 'recolhido', 'em_entrega')
      )
  );
$$;

REVOKE ALL ON FUNCTION public.dispatch_driver_can_keep_offer(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.dispatch_driver_eligible(p_driver uuid, p_bairro text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.dispatch_driver_can_keep_offer(p_driver) AND EXISTS (
    SELECT 1
    FROM public.drivers dr
    LEFT JOIN public.driver_delivery_coverage dc ON dc.driver_id = dr.id
    LEFT JOIN public.fleet_delivery_coverage fc ON fc.fleet_id = dr.fleet_id
    WHERE dr.id = p_driver
      AND dr.last_location_update > statement_timestamp() - interval '2 minutes'
      AND dr.current_lat BETWEEN -90 AND 90 AND dr.current_lng BETWEEN -180 AND 180
      AND nullif(btrim(p_bairro), '') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM unnest(coalesce(dc.neighborhoods, fc.neighborhoods)) AS zone(name)
        WHERE lower(btrim(zone.name)) = lower(btrim(p_bairro))
      )
  );
$$;

-- Coverage and GPS determine who gets a new offer. Keep an issued offer
-- actionable until its deadline while its recipient is online and free.
DO $migration$
DECLARE
  v_change record;
  v_definition text;
BEGIN
  FOR v_change IN SELECT * FROM (VALUES
    ('public.get_available_deliveries()',
     'public.dispatch_driver_eligible(dr.id, o.bairro)',
     'public.dispatch_driver_can_keep_offer(dr.id)'),
    ('public.expire_stale_dispatch()',
     'public.dispatch_driver_eligible(a.driver_id, o.bairro)',
     'public.dispatch_driver_can_keep_offer(a.driver_id)'),
    ('public.accept_delivery(uuid)',
     'public.dispatch_driver_eligible(v_driver.id, v_order.bairro)',
     'public.dispatch_driver_can_keep_offer(v_driver.id)')
  ) AS changes(signature, old_call, new_call)
  LOOP
    v_definition := pg_get_functiondef(v_change.signature::regprocedure);
    IF strpos(v_definition, v_change.old_call) = 0 THEN
      RAISE EXCEPTION 'Unexpected dispatch function definition: %', v_change.signature;
    END IF;
    EXECUTE replace(v_definition, v_change.old_call, v_change.new_call);
  END LOOP;
END;
$migration$;
