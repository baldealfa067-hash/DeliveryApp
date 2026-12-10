DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'public.dispatch_offer_next(uuid,double precision,double precision,text)'::regprocedure
  );
BEGIN
  IF strpos(definition, $old$clock_timestamp() + interval '30 seconds'$old$) = 0
    OR strpos(definition, 'Tens 30 segundos para responder à oferta.') = 0 THEN
    RAISE EXCEPTION 'A configuração atual do prazo das ofertas é diferente da esperada.';
  END IF;

  EXECUTE replace(
    replace(definition,
      $old$clock_timestamp() + interval '30 seconds'$old$,
      $new$clock_timestamp() + interval '2 minutes'$new$),
    'Tens 30 segundos para responder à oferta.',
    'Tens 2 minutos para responder à oferta.'
  );
END;
$migration$;

-- Give offers that are still visible the same response window.
UPDATE public.dispatch_attempts
SET expires_at = offered_at + interval '2 minutes'
WHERE outcome = 'pendente'
  AND expires_at > statement_timestamp()
  AND expires_at <= offered_at + interval '31 seconds';
