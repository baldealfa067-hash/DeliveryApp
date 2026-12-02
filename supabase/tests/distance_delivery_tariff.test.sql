BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;

SELECT plan(12);
SELECT is(public.calculate_delivery_road_fee(0, 500, 500), 500::numeric, 'same point gets minimum fee');
SELECT is(public.calculate_delivery_road_fee(999, 500, 500), 500::numeric, '999 m gets minimum fee');
SELECT is(public.calculate_delivery_road_fee(1000, 500, 500), 500::numeric, '1 km gets minimum fee');
SELECT is(public.calculate_delivery_road_fee(1001, 500, 500), 550::numeric, '1001 m rounds up to the next 50 CFA');
SELECT is(public.calculate_delivery_road_fee(1500, 500, 500), 750::numeric, '1.5 km is billed proportionally');

INSERT INTO auth.users (id) VALUES ('83288b79-05eb-46f6-9819-0fe3ab2e71c3'), ('b53b5d24-31ed-4a10-8a69-c23b76584573');
INSERT INTO public.delivery_route_quotes
  (id, user_id, bairro, pickup_lat, pickup_lng, destination_lat, destination_lng, meters,
   first_km_cfa, extra_km_cfa, fee, expires_at)
VALUES
  ('f192b66c-898c-45d6-a2df-17eae329fa81','83288b79-05eb-46f6-9819-0fe3ab2e71c3',
   'bandim',11.85,-15.6,11.86,-15.61,1500,500,500,750,clock_timestamp() + interval '5 minutes'),
  ('f192b66c-898c-45d6-a2df-17eae329fa82','83288b79-05eb-46f6-9819-0fe3ab2e71c3',
   'bandim',11.85,-15.6,11.86,-15.61,1500,500,500,750,clock_timestamp() - interval '1 second');

SET LOCAL request.jwt.claim.sub = 'b53b5d24-31ed-4a10-8a69-c23b76584573';
SELECT throws_ok(
  $$ SELECT public.consume_delivery_road_quote('f192b66c-898c-45d6-a2df-17eae329fa81',NULL,'Bandim',11.85,-15.6,11.86,-15.61) $$,
  'PT409', 'Atualiza a taxa de entrega antes de confirmar.', 'rejects a quote from a different user');

SET LOCAL request.jwt.claim.sub = '83288b79-05eb-46f6-9819-0fe3ab2e71c3';
SELECT throws_ok(
  $$ SELECT public.consume_delivery_road_quote('f192b66c-898c-45d6-a2df-17eae329fa81',NULL,'Bandim',11.85,-15.6,11.87,-15.61) $$,
  'PT409', 'Atualiza a taxa de entrega antes de confirmar.', 'rejects a changed destination');
SELECT throws_ok(
  $$ SELECT public.consume_delivery_road_quote('f192b66c-898c-45d6-a2df-17eae329fa82',NULL,'Bandim',11.85,-15.6,11.86,-15.61) $$,
  'PT409', 'Atualiza a taxa de entrega antes de confirmar.', 'rejects an expired quote');

SELECT throws_ok(
  $$ DO $body$ BEGIN
    PERFORM public.consume_delivery_road_quote('f192b66c-898c-45d6-a2df-17eae329fa81',NULL,'Bandim',11.85,-15.6,11.86,-15.61);
    RAISE EXCEPTION 'Pedido recusado';
  END; $body$ $$,
  'P0001', 'Pedido recusado', 'a failed checkout rolls back consumption');
SELECT is(
  (public.consume_delivery_road_quote('f192b66c-898c-45d6-a2df-17eae329fa81',NULL,'Bandim',11.85,-15.6,11.86,-15.61)).fee,
  750::numeric, 'consumes a valid quote and returns the recorded fee');
SELECT throws_ok(
  $$ SELECT public.consume_delivery_road_quote('f192b66c-898c-45d6-a2df-17eae329fa81',NULL,'Bandim',11.85,-15.6,11.86,-15.61) $$,
  'PT409', 'Atualiza a taxa de entrega antes de confirmar.', 'rejects reuse after checkout');
SELECT ok(
  NOT has_function_privilege('authenticated','public.consume_delivery_road_quote(uuid,uuid,text,double precision,double precision,double precision,double precision)','EXECUTE'),
  'only server checkout routines can consume quotes');

SELECT * FROM finish();
ROLLBACK;
