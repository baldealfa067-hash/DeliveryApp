-- Enable restaurant callback for approved businesses automatically.
-- Keep the existing per-order authorization, driver consent and acceptance rules.
DO $migration$
DECLARE
  fn regprocedure;
  definition text;
  previous_gate constant text := 'JOIN public.restaurant_driver_callback_pilot p ON p.business_id = o.business_id';
  approved_gate constant text := 'JOIN public.profiles p ON p.id = o.business_id AND p.profile_type = ''business'' AND p.verification_status = ''aprovado''';
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.get_restaurant_driver_callbacks(uuid)'::regprocedure,
    'public.prepare_restaurant_driver_callback(uuid,uuid)'::regprocedure
  ] LOOP
    definition := pg_get_functiondef(fn);
    IF strpos(definition, previous_gate) = 0 OR
      (length(definition) - length(replace(definition, previous_gate, ''))) <> length(previous_gate)
    THEN
      RAISE EXCEPTION 'Unexpected callback gate in %', fn;
    END IF;
    EXECUTE replace(definition, previous_gate, approved_gate);
  END LOOP;
END;
$migration$;
