import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
const db=new PGlite();
const ids=Array.from({length:11},(_,i)=>"10000000-0000-4000-a000-"+String(i+1).padStart(12,"0"));
const [owner,other,business,foreign,water,rice,untracked,menu,foreignWater,duplicate,unused]=ids;
const migration=process.argv[2]??"supabase/migrations/20261216184402_itudoo_ai_stock_actions.sql";
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const actor=(id)=>val("select set_config('request.test_uid',$1,false)",[id]);
const prepare=(name,action,amount=null,unit=null,next=null,b=business)=>val("select public.itudoo_ai_prepare_stock_action($1,$2,$3,$4,$5,$6)",[b,action,name,amount,unit,next]);
const apply=(id,b=business)=>val("select public.itudoo_ai_apply_stock_action($1,$2)",[b,id]);
try{
await db.exec(`
 create role authenticated; create role anon; create role service_role; create schema auth; create schema itudoo_ai_pilot_private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.test_uid',true),'')::uuid$$;
 create table auth.users(id uuid primary key);
 create table public.profiles(id uuid primary key,user_id uuid);
 create function public.is_business_owner(uuid) returns boolean language sql stable as $$select exists(select 1 from public.profiles p where p.id=$1 and p.user_id=auth.uid())$$;
 create function public.has_role(uuid,text) returns boolean language sql stable as $$select false$$;
 create table public.restaurant_products(id uuid primary key default gen_random_uuid(),business_id uuid,name text,unit text,menu_item_id uuid,track_inventory bool,inventory_qty numeric default 0,purchase_by_weight bool default false,average_unit_cost numeric,kind text default 'ingredient');
 create table public.menu_items(id uuid primary key,business_id uuid,name text,track_stock bool,stock_qty integer);
 create table public.restaurant_inventory_movements(id uuid primary key,business_id uuid,product_id uuid,purchase_id uuid,delta numeric,reason text,recorded_by uuid,recorded_at timestamptz default now());
 create table public.stock_adjustments(menu_item_id uuid,delta integer,qty_antes integer,qty_depois integer,motivo text,created_by uuid);
 create table itudoo_ai_pilot_private.owners(business_id uuid,owner_id uuid,enabled bool);
 insert into auth.users values ('${owner}'),('${other}');
 insert into public.profiles values ('${business}','${owner}'),('${foreign}','${other}');
 insert into itudoo_ai_pilot_private.owners values ('${business}','${owner}',true),('${foreign}','${other}',true);
 insert into public.menu_items values ('${menu}','${business}','Água pública',true,6);
 insert into public.restaurant_products(id,business_id,name,unit,menu_item_id,track_inventory,inventory_qty,purchase_by_weight,average_unit_cost) values
 ('${water}','${business}','Água','un','${menu}',false,0,false,200),
 ('${rice}','${business}','Arroz','kg',null,true,4.500,false,800),
 ('${untracked}','${business}','Sal','kg',null,false,0,false,null),
 ('${foreignWater}','${foreign}','Água','un',null,true,50,false,null);
`);
const menuSql=await readFile("supabase/migrations/20260915160000_fase2_1_stock_atomico_e_numero_de_pedido.sql","utf8");
await db.exec(menuSql.slice(menuSql.indexOf("CREATE OR REPLACE FUNCTION public.set_menu_item_stock"),menuSql.indexOf("-- 5. Cancelar devolve o stock")).trimEnd());
const adjustSql=await readFile("supabase/migrations/20261209110538_restaurant_weighted_purchase_inventory.sql","utf8");
await db.exec(adjustSql.slice(adjustSql.indexOf("CREATE FUNCTION public.adjust_restaurant_inventory")));
await db.exec(await readFile(migration,"utf8"));

await db.exec(await readFile("supabase/migrations/20261216221518_itudoo_ai_stock_batches.sql","utf8"));
const prep=(lines,req=crypto.randomUUID(),house=business)=>val("select public.itudoo_ai_prepare_stock_batch($1,$2,$3)",[house,req,JSON.stringify(lines)]);
const confirm=(id,house=business)=>val("select public.itudoo_ai_apply_stock_batch($1,$2)",[house,id]);
const receipt=(house=business)=>val("select public.itudoo_ai_stock_batch_receipts($1)",[house]);
const add=(name,amount,unit)=>({name,amount,unit,action:"add_stock"});
const moves=()=>val("select count(*)::int from public.restaurant_inventory_movements");
const stock=()=>val("select stock_qty from public.menu_items");
await assert.rejects(()=>db.query("update public.restaurant_products set name='  águA  ' where id=$1",[rice]),/duplicate key/);
assert.equal(await val("select count(*)::int from public.restaurant_products where lower(name)=lower('Água')"),2,"same normalized name remains legal across two tenants");
await actor(owner);
await db.exec("set role authenticated");
await assert.rejects(()=>prep([add("Água",1,"un")]),/Fase 1 desativada/);
await db.exec("reset role; update itudoo_ai_pilot_private.owners set phase1_enabled=true; set role authenticated");
const unresolved=await prep([add("Água",2,"un"),add("Ilegível",2,"kg")]);
assert.equal(unresolved.status,"needs_input");assert.equal(unresolved.lines[1].status,"product_match");
const req=crypto.randomUUID();
const lines=[add("Água",2,"un"),add("Arroz",1.25,"kg")];
const failed=await prep(lines,req);
assert.equal(failed.status,"ready");assert.equal((await prep(lines,req)).id,failed.id);
assert.equal((await prep([add("Água",3,"un")],req)).status,"request_conflict");
assert.ok(failed.lines.every(row=>!("id" in row)));
await db.exec("reset role");
assert.equal(await moves(),0);assert.equal(await stock(),6);
const child=await val("select children->0->>'id' from itudoo_ai_pilot_private.stock_batches where id=$1",[failed.id]);
await db.exec("set role authenticated");
assert.equal((await apply(child)).status,"batch_only");
await actor(other);
await assert.rejects(()=>confirm(failed.id),/Acesso negado/);
assert.equal((await confirm(failed.id,foreign)).status,"not_found");
await actor(owner);
await db.exec("reset role");
await db.exec("update public.restaurant_products set inventory_qty=9 where name='Arroz'");
await db.exec("set role authenticated");
assert.deepEqual(await confirm(failed.id),{status:"changed",line:2});assert.deepEqual(await receipt(),[]);
await db.exec("reset role");
assert.equal(await stock(),6);assert.equal(await moves(),0,"first movement rolled back when second line was stale");
assert.equal(await val("select count(*)::int from itudoo_ai_pilot_private.stock_batch_events where event='blocked' and batch_id=$1",[failed.id]),1);
await db.exec("set role authenticated");
const ready=await prep([...lines,{action:"create_stock",name:"Cebola nova",amount:2,unit:"kg",kind:"ingredient"}]);
assert.equal(ready.status,"ready");
assert.equal((await confirm(ready.id)).status,"applied");
assert.equal((await confirm(ready.id)).already,true);
assert.equal((await receipt())[0].lines.length,3);
const cancelled=await prep([{action:"create_stock",name:"Inexistente",amount:0,unit:"un",kind:"resale"}]);
assert.equal((await val("select public.itudoo_ai_cancel_stock_batch($1,$2)",[business,cancelled.id])).status,"cancelled");
assert.equal((await confirm(cancelled.id)).status,"cancelled");
await db.exec("reset role");
assert.equal(await stock(),8);assert.equal(await moves(),3);
assert.equal(await val("select inventory_qty::int from public.restaurant_products where name='Cebola nova'"),2);
assert.equal(await val("select count(*)::int from public.restaurant_products where name='Inexistente'"),0);
await db.exec("set role authenticated");
const reversible=await prep([add("Arroz",1,"kg")]);
assert.equal((await confirm(reversible.id)).status,"applied");
const undo=id=>val("select public.itudoo_ai_undo_stock_batch($1,$2)",[business,id]);
assert.equal((await undo(ready.id)).status,"unavailable");
assert.equal((await undo(reversible.id)).status,"undone");
assert.equal((await undo(reversible.id)).already,true);
assert.equal((await confirm(reversible.id)).status,"undone");
const unsafe=await prep([add("Arroz",1,"kg")]);assert.equal((await confirm(unsafe.id)).status,"applied");
const last=await prep([add("Arroz",1,"kg")]);assert.equal((await confirm(last.id)).status,"applied");
assert.equal((await undo(unsafe.id)).status,"changed");
await db.exec("set role anon");
await assert.rejects(()=>prep(lines),/permission denied/);
await db.exec("reset role");
for(const q of ["UPDATE itudoo_ai_pilot_private.stock_batch_events SET event='applied'",
 "DELETE FROM itudoo_ai_pilot_private.stock_batch_events","TRUNCATE itudoo_ai_pilot_private.stock_batch_events"]){
 await assert.rejects(()=>db.exec(q),/só aceita novos eventos/);
}
console.log("Lote: prévia inerte, validação no formulário, filho protegido, rollback total, criação explícita, recibo, repetição, cancelamento e isolamento.");
} finally { await db.close(); }
