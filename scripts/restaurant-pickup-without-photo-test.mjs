#!/usr/bin/env node
// Isolated PGlite test; no Supabase URL, credentials, network or real orders.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const sql = async (file) => readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8');
const db = new PGlite();
const uid = n => '00000000-0000-4000-a000-' + String(n).padStart(12, '0');
const [driverUser, otherUser, customer, driver, otherDriver, business, order, delivery, parcel, parcelDelivery] =
  Array.from({length: 10}, (_, i) => uid(i + 1));
const v = async (q, a = []) => Object.values((await db.query(q, a)).rows[0])[0];
const user = async (id) => db.query("select set_config('test.uid',$1,false)", [id]);
try {
await db.exec(`
  create role anon; create role authenticated;
  create schema auth; create schema extensions;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
  create function extensions.gen_random_bytes(integer) returns bytea language sql as $$ select decode('04d2','hex') $$;
  create function public.has_role(uuid, text) returns boolean language sql as $$ select false $$;
  create function public.is_business_owner(uuid) returns boolean language sql as $$ select false $$;
  create table public.drivers(id uuid primary key, user_id uuid not null);
  create table public.orders(id uuid primary key, business_id uuid, customer_id uuid, source text default 'online',
    kind text not null, consumption_option text not null default 'entrega', status text not null,
    updated_at timestamptz default now());
  create table public.deliveries(id uuid primary key, order_id uuid references public.orders,
    driver_id uuid references public.drivers, status text not null, picked_up_at timestamptz,
    updated_at timestamptz default now(), created_at timestamptz default now(), code_attempts int not null default 0);
  create table public.delivery_proofs(id uuid primary key default gen_random_uuid(), delivery_id uuid not null references public.deliveries,
    order_id uuid not null references public.orders, driver_id uuid not null references public.drivers,
    stage text not null, photo_url text, gps_verified_at timestamptz, created_at timestamptz default now());
  create table public.notifications(user_id uuid,type text,title text,body text,link text);
  create table public.order_status_history(order_id uuid,status text,note text);
  create function public.get_my_deliveries() returns setof public.deliveries language sql stable as $$
    select d.* from public.deliveries d join public.drivers dr on dr.id=d.driver_id where dr.user_id=auth.uid()
  $$;
  -- Minimal completion seam: use the real proof trigger and validate_delivery_code.
  create function public.complete_delivery(p_delivery_id uuid) returns void language plpgsql as $$
  begin
    update public.deliveries set status='entregue' where id=p_delivery_id;
    update public.orders set status='concluido' where id=(select order_id from public.deliveries where id=p_delivery_id);
  end $$;
  revoke execute on function public.complete_delivery(uuid) from public, anon, authenticated;
`);
await db.exec(await sql('20260906000002_fix_pickup_delivery_status.sql'));
await db.exec('revoke execute on function public.pickup_delivery(uuid) from public, anon, authenticated');
await db.exec(await sql('20261126162747_delivery_confirmation_pin.sql'));
await db.exec('create trigger verify_delivery before update on public.orders for each row execute function public.tg_exige_prova_de_entrega()');
await db.exec(await sql('20261214223000_restaurant_pickup_without_photo.sql'));
await db.query('insert into public.drivers values ($1,$2),($3,$4)',[driver,driverUser,otherDriver,otherUser]);
await db.query("insert into public.orders(id,business_id,customer_id,kind,status) values ($1,$2,$3,'restaurante','motorista_encontrado'),($4,null,$3,'envio','motorista_encontrado')",[order,business,customer,parcel]);
await db.query("insert into public.deliveries(id,order_id,driver_id,status) values ($1,$2,$3,'aceite'),($4,$5,$3,'aceite')",[delivery,order,driver,parcelDelivery,parcel]);

assert.equal(await v("select has_function_privilege('anon','public.confirm_restaurant_pickup(uuid)','EXECUTE')"),false);
assert.equal(await v("select has_function_privilege('authenticated','public.confirm_restaurant_pickup(uuid)','EXECUTE')"),true);
await user(otherUser);
assert.equal(await v('select count(*)::int from public.get_my_deliveries_with_pickup_policy()'),0);
await assert.rejects(db.query('select public.confirm_restaurant_pickup($1)',[delivery]),/não encontrada/);
await user(customer);
assert.equal(await v('select public.get_delivery_confirmation_pin($1)',[order]),'1234');
await user(driverUser);
assert.deepEqual((await db.query('select x->>\'id\' id,x->>\'restaurant_pickup\' restaurant from public.get_my_deliveries_with_pickup_policy() x order by 1')).rows,[
  {id:delivery,restaurant:'true'},{id:parcelDelivery,restaurant:'false'},
]);
await assert.rejects(db.query('select public.confirm_restaurant_pickup($1)',[parcelDelivery]),/não encontrada/);
await assert.rejects(db.query("update public.orders set status='a_caminho' where id=$1",[parcel]),/Confirma esta etapa/);
await db.query('select public.confirm_restaurant_pickup($1)',[delivery]);
assert.equal(await v('select status from public.deliveries where id=$1',[delivery]),'recolhido');
assert.equal(await v('select status from public.orders where id=$1',[order]),'a_caminho');
assert.equal(await v("select count(*)::int from public.delivery_proofs where delivery_id=$1 and stage='pickup' and photo_url is null and pickup_confirmed_at is not null",[delivery]),1);
await db.query('select public.confirm_restaurant_pickup($1)',[delivery]);
assert.equal(await v('select count(*)::int from public.delivery_proofs where order_id=$1',[order]),1);
assert.equal(await v('select count(*)::int from public.notifications'),1);
assert.equal(await v('select count(*)::int from public.order_status_history where order_id=$1',[order]),2);
await assert.rejects(db.query("update public.orders set status='concluido' where id=$1",[order]),/Confirma esta etapa/);
assert.equal(await v('select public.validate_delivery_code($1,$2)',[delivery,'0000']),false);
assert.equal(await v('select status from public.orders where id=$1',[order]),'a_caminho');
assert.equal(await v('select public.validate_delivery_code($1,$2)',[delivery,'1234']),true);
assert.equal(await v('select status from public.orders where id=$1',[order]),'concluido');
assert.equal(await v('select status from public.deliveries where id=$1',[delivery]),'entregue');
await user(customer);
assert.equal(await v("select public.get_order_photo_proof($1,'pickup')->>'tipo'",[order]),'recolha');
assert.equal(await v("select public.get_order_photo_proof($1,'delivery')->>'tipo'",[order]),'codigo');
await user(otherUser);
assert.equal(await v("select public.get_order_photo_proof($1,'pickup')",[order]),null);
console.log('Verificações passaram: recolha sem foto, preservação do envio, permissões, repetição e código final.');
} finally { await db.close(); }
