DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'public.dispatch_offer_next(uuid,double precision,double precision,text)'::regprocedure
  );
BEGIN
  IF strpos(definition, $old$clock_timestamp() + interval '2 minutes'$old$) = 0
    OR strpos(definition, 'Tens 2 minutos para responder à oferta.') = 0 THEN
    RAISE EXCEPTION 'A configuração atual do prazo das ofertas é diferente da esperada.';
  END IF;

  EXECUTE replace(
    replace(definition,
      $old$clock_timestamp() + interval '2 minutes'$old$,
      $new$clock_timestamp() + interval '10 minutes'$new$),
    'Tens 2 minutos para responder à oferta.',
    'Tens 10 minutos para responder à oferta.'
  );
END;
$migration$;

-- Give offers that are still visible the same response window.
UPDATE public.dispatch_attempts
SET expires_at = offered_at + interval '10 minutes'
WHERE outcome = 'pendente'
  AND expires_at > statement_timestamp()
  AND expires_at <= offered_at + interval '121 seconds';
