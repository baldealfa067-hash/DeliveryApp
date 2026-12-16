import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
import {soldProductQuestion} from "../supabase/functions/_shared/itudoo-ai-conversation.ts";
assert.equal(soldProductQuestion("quantos de agua eu vende hoje"),"agua");
assert.equal(soldProductQuestion("Quantas águas vendi ontem?"),"agua");
assert.equal(soldProductQuestion("How many bottles of water did I sell today?"),"water");
assert.equal(soldProductQuestion("Combien de bouteilles d’eau ai-je vendu aujourd'hui ?"),"eau");
assert.equal(soldProductQuestion("Quanto vendi hoje?"),undefined);
assert.equal(soldProductQuestion("Quantos pedidos vendi hoje?"),undefined);
assert.equal(soldProductQuestion("Quantos vendi hoje?"),null);
const db=new PGlite();
try {
 const own="00000000-0000-4000-a000-000000000001", other="00000000-0000-4000-a000-000000000002";
 await db.exec(`create role anon; create role authenticated; create schema auth; create schema itudoo_ai_pilot_private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.test_uid',true),'')::uuid$$;
 create function public.is_business_owner(uuid) returns boolean language sql stable as $$select auth.uid()=$1$$;
 create function public.restaurant_business_day_start(date) returns timestamptz language sql stable as $$select ($1+time '08:00') at time zone 'Africa/Bissau'$$;
 create function public.restaurant_business_day(timestamptz) returns date language sql stable as $$select (($1 at time zone 'Africa/Bissau')-interval '8 hours')::date$$;
 create table itudoo_ai_pilot_private.owners(business_id uuid,owner_id uuid,enabled bool);
 create table public.restaurant_operation_start(business_id uuid,started_at timestamptz);
 create table public.restaurant_order_receipts(business_id uuid,recorded_at timestamptz,orders jsonb);
 create table public.orders(id integer,business_id uuid,status text,items jsonb,updated_at timestamptz,created_at timestamptz);
 create table public.order_status_history(order_id integer,status text,created_at timestamptz);
 create table public.restaurant_receipt_orders(order_id integer);
 create table public.menu_items(business_id uuid,name text);
 insert into itudoo_ai_pilot_private.owners values ('${own}','${own}',true);
 insert into public.menu_items values ('${own}','Água 1,5 L'),('${own}','Eau minérale'),('${own}','Sumo'),('${other}','Água externa');
 insert into public.restaurant_order_receipts values ('${own}','2026-05-01 10:00+00','[{"number":1,"items":[{"name":"Eau minérale","qty":2,"price":500},{"name":"Eau minérale","qty":50,"price":0,"complimentary":true}]}]');
 insert into public.orders values
   (1,'${own}','concluido','[{"name":"Eau minérale","qty":2,"price":500}]','2026-05-01 10:00+00','2026-05-01 10:00+00'),
   (2,'${own}','entregue','[{"name":"Eau minérale","quantity":3,"price":500}]','2026-05-01 12:00+00','2026-05-01 12:00+00'),
   (3,'${own}','pendente','[{"name":"Eau minérale","qty":61,"price":500}]','2026-05-01 12:00+00','2026-05-01 12:00+00'),
   (4,'${own}','entregue','[{"name":"Eau minérale","qty":33,"price":500}]','2026-05-01 07:59+00','2026-05-01 07:59+00'),
   (5,'${other}','entregue','[{"name":"Eau minérale","qty":65,"price":500}]','2026-05-01 12:00+00','2026-05-01 12:00+00');
 insert into public.restaurant_receipt_orders values (1);`);
 const migration=process.argv[2]??"supabase/migrations/20261216180631_itudoo_ai_product_sales.sql";
 await db.exec(await readFile(migration,"utf8"));
 await db.query("select set_config('request.test_uid',$1,false)",[own]);
 await db.exec("set role authenticated");
 const read=async(id,name)=> (await db.query("select public.itudoo_ai_product_sales($1,$2,'2026-05-01','2026-05-01') as result",[id,name])).rows[0].result.items;
 assert.deepEqual(await read(own,"agua"),[{name:"Água 1,5 L",quantity:0},{name:"Eau minérale",quantity:5}]);
 assert.deepEqual(await read(own,"sumo"),[{name:"Sumo",quantity:0}]);
 assert.deepEqual(await read(own,"produtoinexistente"),[]);
 await assert.rejects(()=>read(other,"agua"),/Acesso negado/);
 console.log("PT/FR/EN, deduplication, unpaid/complimentary lines, boundary, zero, missing and owner isolation checked.");
} finally { await db.close(); }
