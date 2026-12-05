DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.update_order_status(uuid,text,text,integer)'::regprocedure);
  anchor text := '    IF NOT (p_new_status = ANY (v_allowed))';
BEGIN
  IF strpos(definition, anchor) = 0 THEN RAISE EXCEPTION 'Unexpected order transition function'; END IF;
  EXECUTE replace(definition, anchor, anchor || $body$
       AND NOT (p_new_status = 'pronto' AND v_is_owner AND v_consumption = 'entrega'
         AND v_current_status IN ('novo','confirmado')
         AND EXISTS (SELECT 1 FROM public.orders WHERE id=p_order_id AND source='manual'))$body$);
END;
$migration$;
