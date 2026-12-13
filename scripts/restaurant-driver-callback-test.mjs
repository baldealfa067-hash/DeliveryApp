import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, "0");
const owner = id(1), otherOwner = id(2), driverUser = id(3), driver = id(4), business = id(5);
const order = id(6), delivery = id(7), otherBusiness = id(8), otherOrder = id(9), otherDelivery = id(10);
const driverTwo = id(11), driverTwoUser = id(12);
const sql = (name) => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
const as = async (user) => db.query("select set_config('test.user', $1, false)", [user]);
const scalar = async (query, params = []) => (await db.query(query, params)).rows[0]?.value;
const get = (o = order) => scalar("select public.get_restaurant_driver_callbacks($1) as value", [o]);
const prepare = (d = driver) => scalar("select public.prepare_restaurant_driver_callback($1,$2) as value", [order, d]);
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.user', true), '')::uuid $$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, user_id uuid);
    CREATE TABLE public.fleets(id uuid PRIMARY KEY, is_active boolean);
    CREATE TABLE public.drivers(id uuid PRIMARY KEY,user_id uuid UNIQUE, fleet_id uuid, phone text, name text,
      is_available boolean, last_location_update timestamptz, current_lat double precision, current_lng double precision);
    CREATE TABLE public.driver_delivery_coverage(driver_id uuid, neighborhoods text[]);
    CREATE TABLE public.fleet_delivery_coverage(fleet_id uuid, neighborhoods text[]);
    CREATE TABLE public.orders(id uuid PRIMARY KEY,business_id uuid,source text,consumption_option text,
      status text,bairro text,fleet_id uuid,updated_at timestamptz);
    CREATE TABLE public.deliveries(id uuid PRIMARY KEY,order_id uuid,created_at timestamptz DEFAULT now(),
      dispatch_retried_at timestamptz,status text,driver_id uuid,fleet_id uuid,accepted_at timestamptz,updated_at timestamptz);
    CREATE TABLE public.dispatch_attempts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      delivery_id uuid,order_id uuid,driver_id uuid,fleet_id uuid,attempt_number int,offered_at timestamptz,
      expires_at timestamptz,outcome text DEFAULT 'pendente',resolved_at timestamptz,drivers_notified int);
    CREATE UNIQUE INDEX one_driver ON public.dispatch_attempts(driver_id) WHERE outcome = 'pendente';
    CREATE UNIQUE INDEX one_delivery ON public.dispatch_attempts(delivery_id) WHERE outcome = 'pendente';
    CREATE TABLE public.notifications(user_id uuid,type text,title text,body text,link text);
    CREATE TABLE public.order_status_history(order_id uuid,status text,note text);
    CREATE FUNCTION public.has_restaurant_permission(p_id uuid,p_area text) RETURNS boolean LANGUAGE sql STABLE AS
      $$ SELECT p_area='orders' AND EXISTS(SELECT 1 FROM public.profiles WHERE id=p_id AND user_id=auth.uid()) $$;
  `);
  // Use the real driver acceptance routine and the final availability predicate.
  const base = await sql("20261126151129_unified_driver_dispatch.sql");
  const coverage = await sql("20261212133728_keep_driver_offers_during_coverage_changes.sql");
  await db.exec(coverage.split("-- Coverage and GPS")[0]);
  const accept = base.match(/CREATE OR REPLACE FUNCTION public\.accept_delivery[\s\S]*?\n\$\$;/)[0]
    .replace("public.dispatch_driver_eligible(v_driver.id, v_order.bairro)", "public.dispatch_driver_can_keep_offer(v_driver.id)");
  await db.exec(accept);
  await db.exec(await sql("20261213151121_restaurant_driver_callback_pilot.sql"));
  await db.exec(`
    INSERT INTO public.profiles VALUES ('${business}','${owner}'), ('${otherBusiness}','${otherOwner}');
    INSERT INTO public.orders VALUES ('${order}','${business}','app','entrega','aguardando_motorista','Antula',NULL,NULL),
      ('${otherOrder}','${otherBusiness}','app','entrega','aguardando_motorista','Antula',NULL,NULL);
    INSERT INTO public.deliveries(id,order_id,status,created_at) VALUES
      ('${delivery}','${order}','pendente', now() - interval '1 minute'),
      ('${otherDelivery}','${otherOrder}','pendente', now());
    INSERT INTO public.drivers(id,user_id,phone,name,is_available) VALUES
      ('${driver}','${driverUser}','+245 955 000 001','Piloto',true),
      ('${driverTwo}','${driverTwoUser}','955000002','Reserva',true);
    INSERT INTO public.driver_delivery_coverage VALUES ('${driver}',ARRAY['Antula']), ('${driverTwo}',ARRAY['Antula']);
  `);
  await as(owner);
  assert.equal(await get(), null, "disabled until a restaurant is enrolled");
  await db.query("insert into public.restaurant_driver_callback_pilot values ($1)", [business]);
  assert.deepEqual((await get()).drivers, [], "no sharing by default");
  await as(driverUser);
  assert.equal(await scalar("select public.get_driver_restaurant_callback() as value"), false);
  await scalar("select public.set_driver_restaurant_callback(true) as value");
  assert.equal(await get(), null, "driver cannot use restaurant lookup");
  await as(driverTwoUser);
  await scalar("select public.set_driver_restaurant_callback(true) as value");
  await as(otherOwner);
  assert.equal(await get(), null, "other restaurant cannot see contacts");
  await assert.rejects(prepare(), /Chamada indisponível/);
  await as(owner);
  assert.equal(await get(otherOrder), null, "non-pilot order is excluded");
  assert.deepEqual((await get()).drivers, [{ id: driver, name: "Piloto" }, { id: driverTwo, name: "Reserva" }]);
  assert.equal(await scalar("select has_function_privilege('anon','public.prepare_restaurant_driver_callback(uuid,uuid)','execute') as value"), false);
  assert.equal(await scalar("select has_table_privilege('authenticated','public.driver_restaurant_callback_consent','update') as value"), false);

  const offer = await prepare();
  assert.equal(offer.phone, "+245955000001");
  const seconds = await scalar("select floor(extract(epoch from (expires_at-now())))::int as value from public.dispatch_attempts");
  assert(seconds > 1725 && seconds < 1745, "deadline is 30 minutes after the order became ready");
  assert.deepEqual((await get()).drivers, [{ id: driver, name: "Piloto" }]);
  await assert.rejects(prepare(driverTwo), /oferta ativa/);
  await prepare();
  assert.equal(await scalar("select count(*)::int as value from public.notifications"), 1, "no duplicate notification");
  assert.equal(await scalar("select driver_id as value from public.deliveries where id=$1", [delivery]), null);
  await assert.rejects(db.query("select public.accept_delivery($1)", [delivery]), /indisponível/);

  await as(driverUser);
  await scalar("select public.set_driver_restaurant_callback(false) as value");
  await as(owner);
  assert.deepEqual((await get()).drivers, [], "revoked sharing while the current offer stays assigned to nobody");
  await assert.rejects(prepare(), /Motorista indisponível/);
  await as(driverUser);
  await db.query("select public.accept_delivery($1)", [delivery]);
  assert.equal(await scalar("select status as value from public.orders where id=$1", [order]), "motorista_encontrado");
  await as(owner);
  assert.equal(await get(), null, "hide contacts after the driver's acceptance");

  await db.exec("update public.deliveries set status='pendente', driver_id=null, created_at=now()-interval '31 minutes'; update public.orders set status='aguardando_motorista'");
  assert.equal((await get()).expired, true);
  await assert.rejects(prepare(driverTwo), /prazo terminou/);
  await db.query("update public.deliveries set dispatch_retried_at=now() where id=$1", [delivery]);
  assert.equal((await get()).expired, false);
  assert.equal((await prepare(driverTwo)).phone, "955000002");
  console.log("OK: pilot, privacy, consent, offer, acceptance, expiry and retry");
} finally {
  await db.close();
}
