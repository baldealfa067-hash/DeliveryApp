#!/usr/bin/env node
// Isolated PGlite test using the actual purchase RPC and fictitious tenants/products.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const file = (path) => readFile(new URL("../supabase/migrations/" + path, import.meta.url), "utf8");
const db = new PGlite();
const ids = Array.from({length: 12}, (_, i) => "00000000-0000-4000-a000-" + String(i + 1).padStart(12,"0"));
const [owner, other, business, another, rice, juice, foreign, supplier, planned, paid, weighted] = ids;
const val = async (query,args=[]) => Object.values((await db.query(query,args)).rows[0])[0];
const user = (id) => db.query("select set_config('test.uid',$1,false)",[id]);
const payload = (items) => JSON.stringify(items);
const save = (id, items, s = null) => val("select public.save_restaurant_market_list($1,$2,current_date+1,$3::jsonb,$4)",[id,business,payload(items),s]);
const saveCash = (id, items, cash, s = null) => val("select public.save_restaurant_market_list_cash($1,$2,current_date+1,$3::jsonb,$4,$5)",[id,business,payload(items),s,cash]);
const validate = (id, items, s = null, method = null) => val("select public.validate_restaurant_market_list($1,$2,current_date,$3::jsonb,$4,$5)",[id,business,payload(items),s,method]);
const quantity = (id) => val("select inventory_qty::float8 from restaurant_products where id=$1",[id]);
try {
await db.exec(`
  create role anon; create role authenticated;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
  create table profiles(id uuid primary key, user_id uuid not null);
  create function is_business_owner(uuid) returns boolean language sql stable security definer set search_path='' as $$
    select exists(select from public.profiles where id=$1 and user_id=auth.uid())
  $$;
  create function restaurant_business_day(timestamptz) returns date language sql stable as $$select current_date$$;
  create table menu_items(id uuid primary key,business_id uuid not null,track_stock boolean,stock_qty integer);
  create table restaurant_products(id uuid primary key,business_id uuid not null,name text not null,unit text not null,
    kind text not null,purchase_by_weight boolean not null default false, menu_item_id uuid, track_inventory boolean not null,
    inventory_qty numeric(15,3) not null default 0, average_unit_cost numeric);
  create function set_menu_item_stock(uuid,integer,boolean,text) returns void language sql as $$
    update public.menu_items set stock_qty=$2 where id=$1
  $$;
  create table restaurant_suppliers(id uuid primary key default gen_random_uuid(),business_id uuid not null,name text not null,unique(business_id,id));
  create table restaurant_purchases(id uuid primary key,business_id uuid not null,supplier_id uuid not null,supplier_name text not null,
    purchased_on date not null,recorded_by uuid not null,lines jsonb not null,total numeric(15,0),consumable_total numeric(15,0),
    paid_amount numeric(15,0), foreign key (business_id,supplier_id) references restaurant_suppliers(business_id,id));
  create table restaurant_supplier_payments(id uuid primary key,purchase_id uuid references restaurant_purchases(id),
    business_id uuid,payment_amount numeric,payment_method text,recorded_by uuid);
  create table restaurant_inventory_movements(business_id uuid,product_id uuid,purchase_id uuid references restaurant_purchases(id)
    deferrable initially deferred,delta numeric,reason text,recorded_by uuid);
`);
const purchases = await file("20261209110538_restaurant_weighted_purchase_inventory.sql");
await db.exec(purchases.slice(purchases.indexOf("CREATE OR REPLACE FUNCTION public.record_restaurant_purchase"),purchases.indexOf("CREATE FUNCTION public.adjust_restaurant_inventory")));
await db.exec(await file("20261214215720_restaurant_market_lists.sql"));
await db.exec(await file("20261214223743_restaurant_market_list_cash.sql"));
await db.query("insert into profiles values ($1,$2),($3,$4)",[business,owner,another,other]);
await db.query("insert into menu_items values ($1,$2,true,2)",[juice,business]);
await db.query(`insert into restaurant_products(id,business_id,name,unit,kind,track_inventory,menu_item_id,purchase_by_weight)
 values ($1,$2,'Arroz','kg','ingredient',true,null,false),($3,$2,'Sumo','un','resale',false,$3,false),
 ($4,$5,'Estrangeiro','un','ingredient',true,null,false),($6,$2,'Perna','un','ingredient',true,null,true)`,[rice,business,juice,foreign,another,weighted]);
await db.query("insert into restaurant_suppliers values ($1,$2,'Fornecedor Teste')",[supplier,business]);
const plan = [{product_id:rice,category:"kitchen",quantity:10,line_total:10000},
  {product_id:juice,category:"bar",quantity:3,line_total:1800}];
const received = [{...plan[0],quantity:8,line_total:8000}, {...plan[1],quantity:2,line_total:1200}];
assert.equal(await val("select has_function_privilege('anon','public.save_restaurant_market_list_cash(uuid,uuid,date,jsonb,uuid,numeric)','execute')"),false);
assert.equal(await val("select has_column_privilege('authenticated','public.restaurant_market_lists','cash_handed','update')"),false);
await user(owner);
assert.equal(await save(planned,plan,supplier),planned);
assert.equal(await val("select cash_handed from restaurant_market_lists where id=$1",[planned]),null);
assert.equal(await saveCash(planned,plan,50000,supplier),planned);
assert.equal(await saveCash(planned,plan,60000,supplier),planned);
assert.equal(await val("select cash_handed::int from restaurant_market_lists where id=$1",[planned]),60000);
await assert.rejects(saveCash(planned,plan,-1,supplier),/francos inteiros/);
await assert.rejects(saveCash(planned,plan,50.5,supplier),/francos inteiros/);
assert.equal(await val("select count(*)::int from restaurant_supplier_payments"),0);
assert.equal(await quantity(rice),0);
assert.equal(await val("select count(*)::int from restaurant_purchases"),0);
assert.equal(await val("select lines->0->>'name' from restaurant_market_lists where id=$1",[planned]),"Sumo");
await assert.rejects(save(paid,[{...plan[0],product_id:foreign}]),/Confirma os produtos/);
await assert.rejects(validate(planned,received),/Escolhe o fornecedor/);
await assert.rejects(validate(planned,[{...received[0],category:"bar"}],supplier),/Confirma os artigos/);
await user(other);
await db.exec("set role authenticated");
assert.equal(await val("select count(*)::int from restaurant_market_lists"),0);
await assert.rejects(validate(planned,received,supplier),/Acesso negado/);
await assert.rejects(saveCash(planned,plan,60000,supplier),/Acesso negado/);
await db.exec("reset role");
await user(owner);
assert.equal(await validate(planned,received,supplier),planned);
assert.equal(await validate(planned,received,supplier),planned);
assert.equal(await quantity(rice),8);
assert.equal(await val("select stock_qty from menu_items where id=$1",[juice]),4);
assert.equal(await val("select (total-paid_amount)::int from restaurant_purchases where id=$1",[planned]),9200);
assert.equal(await val("select count(*)::int from restaurant_supplier_payments"),0);
await assert.rejects(save(planned,plan,supplier),/não pode ser alterada/);
await assert.rejects(saveCash(planned,plan,1,supplier),/não pode ser alterada/);
assert.equal(await val("select cash_handed::int from restaurant_market_lists where id=$1",[planned]),60000);
const weightedPlan = [{product_id:weighted,category:"kitchen",quantity:3,line_total:9000}];
await saveCash(paid,weightedPlan,50000);
await saveCash(paid,weightedPlan,null);
assert.equal(await val("select cash_handed from restaurant_market_lists where id=$1",[paid]),null);
assert.equal(await val("select lines->0->>'unit' from restaurant_market_lists where id=$1",[paid]),"kg");
await assert.rejects(validate(paid,weightedPlan,null,"cash"),/Indica o peso/);
assert.equal(await val("select count(*)::int from restaurant_purchases"),1);
assert.equal(await val("select count(*)::int from restaurant_suppliers"),1);
await validate(paid,[{...weightedPlan[0],quantity:7,purchase_weight_kg:3}],null,"cash");
assert.equal(await quantity(weighted),7);
assert.equal(await val("select (total-paid_amount)::int from restaurant_purchases where id=$1",[paid]),0);
assert.equal(await val("select payment_amount::int from restaurant_supplier_payments where purchase_id=$1",[paid]),9000);
assert.equal(await val("select count(*)::int from restaurant_inventory_movements"),3);
console.log("Lista de feira: plano sem lançamentos, stock recebido, pago/dívida, compra por peso e validação sem duplicados.");
} finally {
  await db.close();
}
