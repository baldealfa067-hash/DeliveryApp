import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {spawnSync} from "node:child_process";
const {AI_RLS_API_URL,AI_RLS_DB_URL,AI_RLS_ANON_KEY,AI_RLS_ISOLATED,AI_RLS_FULL_SCHEMA}=process.env;
assert.equal(AI_RLS_ISOLATED,"yes");assert.equal(AI_RLS_FULL_SCHEMA,"yes");
assert.equal(AI_RLS_API_URL,"http://127.0.0.1:54321");
const d=new URL(AI_RLS_DB_URL);
assert.equal(d.hostname,"127.0.0.1");assert.equal(d.port,"54322");assert.equal(d.username,"supabase_admin");
const claims=t=>JSON.parse(Buffer.from(t.split(".")[1],"base64url").toString());
assert.equal(claims(AI_RLS_ANON_KEY).role,"anon");
const sql=(input,vars={})=>{
 const r=spawnSync("psql",["-X","-qAt","-v","ON_ERROR_STOP=1",...Object.entries(vars).flatMap(([k,v])=>["-v",k+"="+v]),AI_RLS_DB_URL],{input,encoding:"utf8"});
 assert.equal(r.status,0,r.stderr);return r.stdout.trim();
};
assert.equal(sql("SELECT (NOT EXISTS (SELECT 1 FROM auth.users) AND NOT EXISTS (SELECT 1 FROM public.orders))::int;"),"1");
const req=async(path,body,token)=>{
 const r=await fetch(AI_RLS_API_URL+path,{method:"POST",redirect:"error",headers:{"Content-Type":"application/json",apikey:AI_RLS_ANON_KEY,Authorization:"Bearer "+(token??AI_RLS_ANON_KEY)},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
 return {status:r.status,ok:r.ok,data:await r.json().catch(()=>null)};
};
const rpc=(name,body,token)=>req("/rest/v1/rpc/"+name,body,token);
const good=(r,msg)=>{assert.ok(r.ok,msg+": "+JSON.stringify(r));return r.data;};
const signup=async role=>{
 const email="fixture-"+role+"-"+randomUUID()+"@example.com",password="Fixture-test-9-"+randomUUID();
 const u=good(await req("/auth/v1/signup",{email,password}),"signup");
 const {access_token:token}=good(await req("/auth/v1/token?grant_type=password",{email,password}),"login");
 assert.equal(claims(token).role,"authenticated");assert.equal(claims(token).sub,u.user?.id??u.id);
 return {id:claims(token).sub,token};
};
const owner=await signup("owner"),cashier=await signup("cashier"),other=await signup("other-owner");
sql(`INSERT INTO public.user_roles(user_id,role) VALUES (:'owner','business'),(:'other','business') ON CONFLICT DO NOTHING;
 UPDATE public.profiles SET name='Restaurante de teste',category='restaurant',phone='111111111',location='Bissau',profile_type='business' WHERE user_id IN (:'owner',:'other');`,{owner:owner.id,other:other.id});
const restaurant=sql("SELECT id FROM public.profiles WHERE user_id=:'owner';",{owner:owner.id});
const otherRestaurant=sql("SELECT id FROM public.profiles WHERE user_id=:'owner';",{owner:other.id});
assert.notEqual(restaurant,otherRestaurant);
sql(`INSERT INTO public.restaurant_team(user_id,business_id,permissions) VALUES (:'cashier',:'restaurant',ARRAY['orders','finance']);
 INSERT INTO public.restaurant_cashier_settings(business_id,mode,opens_at,closes_at) VALUES (:'restaurant','opening','08:00','07:59');`,{cashier:cashier.id,restaurant});
const [o1,o2,o3]=Array.from({length:3},()=>randomUUID());
const items=[{name:"Água",price:500,qty:1},{name:"Água",price:0,qty:1,complimentary:true},{name:"Atiéké",price:12000,qty:1}];
const now=new Date().toISOString();
sql(`INSERT INTO public.orders(id,business_id,source,items,total,status,consumption_option,payment_method,payment_status,customer_name,order_number,kind,updated_at)
 VALUES (:'o1',:'restaurant','manual',:'items'::jsonb,12500,'confirmado','para_levar','entrega','pendente','Cliente fictício',485,'restaurante',:'now'),
 (:'o2',:'restaurant','manual',:'items'::jsonb,12500,'confirmado','para_levar','entrega','pendente','Cliente fictício',489,'restaurante',:'now'),
 (:'o3',:'restaurant','manual',:'items'::jsonb,12500,'confirmado','para_levar','entrega','pendente','Cliente fictício',490,'restaurante',:'now');`,{restaurant,o1,o2,o3,now,items:JSON.stringify(items)});
const getSnapshot=(token,order=o1)=>rpc("get_restaurant_order_credit_snapshot",{p_business_id:restaurant,p_order_id:order},token);
for(const u of [undefined,other.token]) { const r=await getSnapshot(u);assert.ok(!r.ok && [401,403,404].includes(r.status),JSON.stringify(r)); }
const snap=good(await getSnapshot(cashier.token),"cashier reads the authoritative version before confirming");
assert.equal(Number(snap.total),12500); assert.deepEqual(snap.items,items); assert.equal(typeof snap.updated_at,"string");
const ts=snap.updated_at;
const body={p_id:randomUUID(),p_business_id:restaurant,p_order_id:o1,p_expected_updated_at:ts,p_total:12500,p_received:500,p_method:"cash",p_name:"Cliente Teste",p_phone:"955111999",p_credit_lines:[{item_index:2,quantity:1}]};
const settle=(token,p=body)=>rpc("settle_restaurant_order_with_credit",p,token);
for(const u of [undefined,other.token]){const r=await settle(u); assert.ok(!r.ok && [401,403,404].includes(r.status),JSON.stringify(r));}
const offer=await settle(cashier.token,{...body,p_credit_lines:[{item_index:1,quantity:1}]});assert.equal(offer.data.code,"22023");
const stale=await settle(cashier.token,{...body,p_expected_updated_at:"2026-01-01T00:00:00Z"});assert.equal(stale.data.code,"PT409");
const done=good(await settle(cashier.token),"cashier receives 500 and records 12000 on credit");
assert.deepEqual(done,{credit_id:body.p_id,received:500,balance:12000});
assert.deepEqual(good(await settle(cashier.token),"idempotent retry"),done);
assert.equal((await getSnapshot(cashier.token)).data.code,"PT409");
const second={...body,p_id:randomUUID(),p_order_id:o2,p_expected_updated_at:good(await getSnapshot(cashier.token,o2),"read second").updated_at,p_received:6250,p_method:"orange_money"};delete second.p_credit_lines;
assert.equal(good(await settle(cashier.token,second),"half payment").balance,6250);
const full={...second,p_id:randomUUID(),p_order_id:o3,p_expected_updated_at:good(await getSnapshot(owner.token,o3),"read third").updated_at,p_received:0,p_method:""};
assert.equal(good(await settle(owner.token,full),"full credit").balance,12500);
const sessions=good(await rpc("get_restaurant_cashier_sessions",{p_business_id:restaurant},cashier.token),"cashier totals");
assert.equal(sessions.length,1);assert.equal(Number(sessions[0].cash),500);assert.equal(Number(sessions[0].orange),6250);assert.equal(Number(sessions[0].sale_count),2);
assert.equal(sql("select count(*) from public.restaurant_order_receipts"),"0");
assert.equal(sql("select count(*) from public.restaurant_customer_credit_payments"),"2");
assert.equal(sql("SELECT count(*) FROM public.orders WHERE status='concluido' AND payment_status='pendente'"),"3");
console.log("PASS full schema HTTP: cashier 500 cash, 12000 debt, zero offer, 6250 Orange Money partial, full credit, no duplicate, anon/cross-tenant blocked, exact closing amounts.");
