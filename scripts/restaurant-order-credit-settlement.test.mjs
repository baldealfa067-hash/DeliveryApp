import assert from "node:assert/strict";
import {readFileSync,readdirSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
const mig="supabase/migrations/";
const fname=readdirSync(mig).find(f=>f.endsWith("_restaurant_order_credit_settlement.sql"));
assert.ok(fname);
const db=new PGlite(), credit0=readFileSync(mig+"20261205181825_restaurant_operations.sql","utf8");
const owner=crypto.randomUUID(), cashier=crypto.randomUUID(), tenant=crypto.randomUUID(), outsider=crypto.randomUUID(), otherTenant=crypto.randomUUID();
const at="2026-12-16T20:14:31Z";
const ids=Array.from({length:7},()=>crypto.randomUUID());
const id=()=>crypto.randomUUID();
const items=[{name:"Água",price:500,qty:1},{name:"Água",price:0,qty:1,complimentary:true},{name:"Atiéké",price:12000,qty:1}];
const role=async sub=>{await db.exec("RESET ROLE");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[sub]);await db.exec("SET ROLE authenticated");};
const exec=(r,o,received=0,method="",selection=null,business=tenant,time=at,total=12500)=>
 db.query("select public.settle_restaurant_order_with_credit($1,$2,$3,$4,$5,$6,$7,'Cliente Teste','955111999',NULL,$8::jsonb) as x",[r,business,o,time,total,received,method,selection===null?null:JSON.stringify(selection)]).then(v=>v.rows[0].x);
try{
 await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() returns uuid language sql AS $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 CREATE FUNCTION public.has_restaurant_permission(uuid,text) returns boolean language sql AS $$
 SELECT $2='orders' AND (($1='${tenant}' AND auth.uid() IN ('${owner}','${cashier}')) OR ($1='${otherTenant}' AND auth.uid()='${outsider}'))
 $$;
 CREATE TABLE public.orders(id uuid primary key,business_id uuid not null,restaurant_group_id uuid,source text default 'manual',
 consumption_option text default 'comer_no_local',table_number int default 2,status text default 'confirmado',
 payment_status text default 'pendente',payment_method text default 'entrega',payment_proof_url text,
 total numeric,items jsonb,updated_at timestamptz);
 CREATE TABLE public.restaurant_receipt_orders(order_id uuid primary key);
 CREATE TABLE public.restaurant_customer_credit(id uuid primary key,business_id uuid,customer_name text,customer_phone text,
 due_on date,total numeric,paid_amount numeric not null default 0,recorded_by uuid);
 CREATE TABLE public.restaurant_customer_credit_orders(order_id uuid primary key,credit_id uuid references public.restaurant_customer_credit(id));
 CREATE TABLE public.restaurant_customer_credit_payments(id uuid primary key,credit_id uuid references public.restaurant_customer_credit(id),
 business_id uuid,amount numeric,method text,recorded_by uuid);
 CREATE FUNCTION public.update_order_status(uuid,text,text,text) RETURNS void LANGUAGE sql AS $$UPDATE public.orders SET status=$2 WHERE id=$1$$;
 CREATE FUNCTION public.fail_credit_payment() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
 IF NEW.amount=999 THEN RAISE EXCEPTION 'simulated cashier failure';END IF; RETURN NEW; END$$;
 CREATE TRIGGER fail_test BEFORE INSERT ON public.restaurant_customer_credit_payments FOR EACH ROW EXECUTE FUNCTION public.fail_credit_payment();
 `);
 await db.exec(credit0.slice(credit0.indexOf("CREATE FUNCTION public.record_restaurant_customer_credit("),credit0.indexOf("-- A sale on credit")));
 await db.exec(readFileSync(mig+fname,"utf8"));
 for(const o of ids)await db.query("INSERT INTO public.orders(id,business_id,total,items,updated_at) values($1,$2,12500,$3,$4)",[o,tenant,JSON.stringify(items),at]);
 await db.exec("SET ROLE anon");
 await assert.rejects(()=>exec(id(),ids[0]),/permission denied/i);
 await role(outsider);
 await assert.rejects(()=>exec(id(),ids[0]),/Acesso negado/i);
 await role(cashier);
 const request=id();
 assert.deepEqual(await exec(request,ids[0],500,"cash",[{item_index:2,quantity:1}]),{credit_id:request,received:500,balance:12000});
 assert.deepEqual(await exec(request,ids[0],500,"cash",[{item_index:2,quantity:1}]),{credit_id:request,received:500,balance:12000});
 await assert.rejects(()=>exec(request,ids[0],501,"cash"),/liquidação mudou/i);
 await assert.rejects(()=>exec(id(),ids[0],500,"cash"),/pedido mudou|alterado ou fechado/i);
 const full=id();
 assert.deepEqual(await exec(full,ids[1]),{credit_id:full,received:0,balance:12500});
 const partial=id();
 assert.deepEqual(await exec(partial,ids[2],6250,"orange_money"),{credit_id:partial,received:6250,balance:6250});
 await assert.rejects(()=>exec(id(),ids[3],999,"cash"),/simulated cashier failure/);
 await assert.rejects(()=>exec(id(),ids[4],500,"cash",[{item_index:1,quantity:1}]),/Oferta/);
 await assert.rejects(()=>exec(id(),ids[4],500,"cash",[{item_index:2,quantity:2}]),/Oferta/);
 await assert.rejects(()=>exec(id(),ids[4],500,"cash",[{item_index:2,quantity:1},{item_index:2,quantity:1}]),/Oferta/);
 await assert.rejects(()=>exec(id(),ids[4],6250,"cash",[{item_index:2,quantity:1}]),/não corresponde/);
 await assert.rejects(()=>exec(id(),ids[5],500,"cash",null,tenant,"2026-12-15T20:14:31Z"),/pedido mudou/);
 await assert.rejects(()=>exec(id(),ids[6],0,"cash"),/valor recebido/);
 await db.exec("RESET ROLE");
 const failed=await db.query("SELECT status,(select count(*)::int from public.restaurant_customer_credit_orders where order_id=$1) credits FROM public.orders WHERE id=$1",[ids[3]]);
 assert.deepEqual(failed.rows,[{status:"confirmado",credits:0}],"Confirm and credit rollback when recording the payment fails");
 await assert.rejects(()=>db.query("UPDATE public.orders SET status='cancelado' WHERE id=$1",[ids[0]]),/Não pode ser anulado/);
 await db.query("UPDATE public.orders SET status='cancelado' WHERE id=$1",[ids[6]]);
 const counts=await db.query("SELECT method,count(*)::int n,sum(amount)::int amount FROM public.restaurant_customer_credit_payments GROUP BY method ORDER BY method");
 assert.deepEqual(counts.rows,[{method:"cash",n:1,amount:500},{method:"orange_money",n:1,amount:6250}]);
 assert.equal((await db.query("SELECT total::int,paid_amount::int FROM public.restaurant_customer_credit WHERE id=$1",[request])).rows[0].paid_amount,500);
 assert.deepEqual((await db.query("SELECT items,payment_status FROM public.orders WHERE id=$1",[ids[0]])).rows[0],{items,payment_status:"pendente"});
 console.log("Credit settlement: full order, partial amount, product selection, offers, exact cash, replay, stale versions and atomic rollback passed.");
} finally {await db.close();}
