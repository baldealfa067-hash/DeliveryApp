import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {spawnSync} from "node:child_process";
const {AI_RLS_API_URL,AI_RLS_DB_URL,AI_RLS_ANON_KEY,AI_RLS_ISOLATED,AI_RLS_FULL_SCHEMA}=process.env;
assert.equal(AI_RLS_ISOLATED,"yes","Use exclusivamente uma instalação Supabase local vazia e descartável.");
const api=new URL(AI_RLS_API_URL),db=new URL(AI_RLS_DB_URL);
const local=u=>["localhost","127.0.0.1","[::1]"].includes(u.hostname);
assert.ok(local(api)&&api.protocol==="http:"&&api.pathname==="/"&&!api.username&&!api.password&&!api.search&&!api.hash);
assert.ok(local(db)&&["postgres:","postgresql:"].includes(db.protocol)&&!db.search&&!db.hash);
const claims=t=>JSON.parse(Buffer.from(t.split(".")[1],"base64url").toString());
assert.equal(claims(AI_RLS_ANON_KEY).role,"anon");
const sql=(input,vars={})=>{
 const p=spawnSync("psql",["--no-psqlrc","--quiet","--no-align","--tuples-only","--set","ON_ERROR_STOP=1",...Object.entries(vars).flatMap(([k,v])=>["--set",`${k}=${v}`]),AI_RLS_DB_URL],{input,encoding:"utf8"});
 if(p.error)throw p.error;
 if(p.status!==0)throw Error(`Fixtures locais: ${p.stderr.slice(0,900)}`);
 return p.stdout.trim();
};
const full=AI_RLS_FULL_SCHEMA==="yes";
assert.equal(sql(full?"SELECT (NOT EXISTS(SELECT 1 FROM auth.users))::int;":
 "SELECT (NOT EXISTS(SELECT 1 FROM auth.users) AND NOT EXISTS(SELECT 1 FROM public.profiles))::int;"),"1","Recusado: a instalação descartável já contém contas.");
const req=async(path,{token,body}={})=>{
 const r=await fetch(new URL(path,api),{method:body===undefined?"GET":"POST",redirect:"error",signal:AbortSignal.timeout(15000),headers:{apikey:AI_RLS_ANON_KEY,Authorization:`Bearer ${token??AI_RLS_ANON_KEY}`,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
 let json;try{json=await r.json()}catch{json=null}return {ok:r.ok,status:r.status,json};
};
const ok=(r,label)=>{assert.ok(r.ok,`${label}: HTTP ${r.status}, ${r.json?.code??""}`);return r.json};
const deny=(r,label)=>assert.ok([401,403].includes(r.status)||r.json?.code==="42501",`${label}: HTTP ${r.status}`);
const hidden=(r,label)=>{if(r.ok)assert.deepEqual(r.json,[],label);else deny(r,label)};
const run=randomUUID(),ids=[];
async function signup(role){
 const email=`fixture-${role}-${run}@example.com`,password=`Local-test!9-${randomUUID()}`;
 const user=ok(await req("/auth/v1/signup",{body:{email,password}}),"signup");
 const id=user.user?.id??user.id;assert.match(id,/^[\da-f-]{36}$/i);assert.ok(!ids.includes(id));ids.push(id);
 const {access_token:token}=ok(await req("/auth/v1/token?grant_type=password",{body:{email,password}}),"login: confirmação de email deve estar desativada localmente");
 assert.equal(claims(token).role,"authenticated");assert.equal(claims(token).sub,id);
 assert.equal(ok(await req("/auth/v1/user",{token}),"GoTrue session").id,id);return {id,token};
}
const rpc=(u,n,body)=>req(`/rest/v1/rpc/${n}`,{token:u?.token,body});
const products=(u,b)=>req(`/rest/v1/restaurant_products?select=id,name,inventory_qty&business_id=eq.${b}&order=name`,{token:u?.token});
const prep=(u,b,lines)=>rpc(u,"itudoo_ai_prepare_stock_batch",{p_business_id:b,p_request_id:randomUUID(),p_lines:lines});
const apply=(u,b,id)=>rpc(u,"itudoo_ai_apply_stock_batch",{p_business_id:b,p_batch_id:id});
const receipts=(u,b)=>rpc(u,"itudoo_ai_stock_batch_receipts",{p_business_id:b});
const qty=(rows,id)=>Number(rows.find(r=>r.id===id)?.inventory_qty);
const add=(name,amount)=>({action:"add_stock",name,amount,unit:"un"});
let [A,B]=Array.from({length:2},()=>randomUUID());
const [p1,p2,p3]=Array.from({length:3},()=>randomUUID());
const n1="Fixture A caixa",n2="Fixture A saco";
try{
 const a=await signup("owner-a"),b=await signup("owner-b"),c=await signup("cashier-a"),m=await signup("manager-a");
 if(full){
  const vars={ua:a.id,ub:b.id};
  sql(`INSERT INTO public.user_roles(user_id,role) VALUES (:'ua','business'),(:'ub','business') ON CONFLICT DO NOTHING;
   UPDATE public.profiles SET name='Fixture A',category='restaurant',phone='111111111',location='Bissau',profile_type='business' WHERE user_id=:'ua';
   UPDATE public.profiles SET name='Fixture B',category='restaurant',phone='222222222',location='Bissau',profile_type='business' WHERE user_id=:'ub';`,vars);
  A=sql("SELECT id FROM public.profiles WHERE user_id=:'u';",{u:a.id});
  B=sql("SELECT id FROM public.profiles WHERE user_id=:'u';",{u:b.id});
  assert.match(A,/^[\da-f-]{36}$/i);assert.match(B,/^[\da-f-]{36}$/i);assert.notEqual(A,B);
 }
 sql(`BEGIN;
 ${full?"":`INSERT INTO public.profiles(id,user_id,name,category,phone,location,profile_type)
 VALUES (:'ba',:'ua','Fixture A','restaurant','111111111','Bissau','business'),(:'bb',:'ub','Fixture B','restaurant','222222222','Bissau','business');`}
 INSERT INTO public.restaurant_team(user_id,business_id,permissions) VALUES (:'uc',:'ba',ARRAY['orders','finance']),(:'um',:'ba',ARRAY['orders','finance','commission']);
 INSERT INTO itudoo_ai_pilot_private.owners(business_id,owner_id,enabled,phase1_enabled) VALUES (:'ba',:'ua',true,true),(:'bb',:'ub',true,true);
 INSERT INTO public.restaurant_products(id,business_id,name,unit,kind,track_inventory,inventory_qty)
 VALUES (:'p1',:'ba','Fixture A caixa','un','consumable',true,10),(:'p2',:'ba','Fixture A saco','un','consumable',true,20),(:'p3',:'bb','Fixture B caixa','un','consumable',true,30);
 COMMIT;`,{ba:A,bb:B,ua:a.id,ub:b.id,uc:c.id,um:m.id,p1,p2,p3});
 const mm=ok(await rpc(m,"get_my_restaurant_team_access",{}),"manager membership");
 assert.ok(mm.some(x=>x.business_id===A&&x.permissions.includes("commission")));
 hidden(await products(m,A),"manager private catalogue");
 const cm=ok(await rpc(c,"get_my_restaurant_team_access",{}),"cashier membership");
 assert.ok(cm.some(x=>x.business_id===A&&x.permissions.includes("orders")&&x.permissions.includes("finance")));
 assert.equal(qty(ok(await products(a,A),"A own catalogue"),p1),10);
 assert.equal(qty(ok(await products(b,B),"B own catalogue"),p3),30);
 hidden(await products(a,B),"A->B catalogue");hidden(await products(b,A),"B->A catalogue");
 hidden(await products(c,A),"cashier private catalogue");hidden(await products(null,A),"anonymous catalogue");
 for(const [u,bid,label] of [[a,B,"A->B"],[b,A,"B->A"],[c,A,"cashier"],[m,A,"manager"],[null,A,"anonymous"]]){
  deny(await prep(u,bid,[add(n1,1)]),`${label} prepare`);
  deny(await apply(u,bid,randomUUID()),`${label} confirm`);
  deny(await receipts(u,bid),`${label} receipts`);
 }
 const addProduct=(u,business_id,name)=>req("/rest/v1/restaurant_products",{token:u.token,body:{business_id,name,unit:"un",kind:"resale",track_inventory:true}});
 const duplicate=await addProduct(a,A,"  FÍXTURE A CAIXA  ");
 assert.equal(duplicate.status,409,"normal JWT direct insert must hit unique normalized index");
 assert.equal(duplicate.json?.code,"23505");
 ok(await addProduct(b,B,"  FÍXTURE A CAIXA  "),"same normalized name in the other restaurant");
 sql("UPDATE itudoo_ai_pilot_private.owners SET phase1_enabled=false WHERE business_id=:'ba';",{ba:A});
 deny(await prep(a,A,[add(n1,1)]),"owner with Phase 1 off");
 deny(await receipts(a,A),"receipt history is also off for the owner");
 sql("UPDATE itudoo_ai_pilot_private.owners SET phase1_enabled=true WHERE business_id=:'ba';",{ba:A});
 const batch=ok(await prep(a,A,[add(n1,2),add(n2,4)]),"prepare stock batch");assert.equal(batch.status,"ready");
 let rows=ok(await products(a,A),"unapplied preview");assert.deepEqual([qty(rows,p1),qty(rows,p2)],[10,20]);
 assert.equal(ok(await apply(b,B,batch.id),"foreign reference").status,"not_found");
 assert.equal(ok(await apply(a,A,batch.id),"confirm").status,"applied");
 assert.equal(ok(await apply(a,A,batch.id),"replay").already,true);
 const reversible=ok(await prep(a,A,[add(n1,2)]),"prepare independent undo fixture");
 assert.equal(ok(await apply(a,A,reversible.id),"apply undo fixture").status,"applied");
 assert.equal(qty(ok(await products(a,A),"temporary stock"),p1),14);
 const visible=ok(await receipts(a,A),"read-only history shows confirmed batch");
 assert.equal(visible.find(x=>x.id===reversible.id)?.can_undo,true);
 const undoBody={p_business_id:A,p_batch_id:reversible.id};
 deny(await rpc(b,"itudoo_ai_undo_stock_batch",undoBody),"other owner cannot undo");
 assert.equal(ok(await rpc(a,"itudoo_ai_undo_stock_batch",undoBody),"undo visible batch").status,"undone");
 assert.equal(qty(ok(await products(a,A),"stock after undo"),p1),12);
 const reverted=ok(await receipts(a,A),"read-only history after undo").find(x=>x.id===reversible.id);
 assert.ok(reverted.undone_at);
 assert.equal(reverted.can_undo,false);
 assert.equal(ok(await rpc(a,"itudoo_ai_undo_stock_batch",undoBody),"undo retry").already,true);
 const stale=ok(await prep(a,A,[add(n1,3),add(n2,5)]),"stale batch");
 const trigger=ok(await prep(a,A,[add(n2,1)]),"intervening change");
 assert.equal(ok(await apply(a,A,trigger.id),"confirm intervening").status,"applied");
 assert.equal(ok(await apply(a,A,stale.id),"atomic refusal").status,"changed");
 rows=ok(await products(a,A),"stock after rollback");assert.deepEqual([qty(rows,p1),qty(rows,p2)],[12,25]);
 assert.equal(qty(ok(await products(b,B),"other restaurant unchanged"),p3),30);
 assert.ok(ok(await receipts(a,A),"A receipts").some(x=>x.id===batch.id));
 assert.ok(!ok(await receipts(b,B),"B receipts").some(x=>x.id===batch.id));
 const draftBody={p_business_id:A,p_request_id:randomUUID(),p_date:new Date(Date.now()-8*3600000).toISOString().slice(0,10),p_auto:false,p_items:[{name:n1,quantity:2,unit:"un",category:"bar",line_total:null}],p_supplier_name:null};
 const juice="Jus de maracuja naturel",variant=juice+" (2)";
 for(const name of [juice,variant,"Sumol"])ok(await addProduct(a,A,name),"distinct catalogue options");
 const chooseJuice=name=>rpc(a,"itudoo_ai_create_market_draft",{...draftBody,p_request_id:randomUUID(),p_items:[{name,quantity:2,unit:"un",category:"bar"}]});
 assert.equal(ok(await chooseJuice("Sumo"),"generic juice").status,"needs_input");
 const chosen=ok(await chooseJuice(variant),"explicit variant");
 assert.equal(chosen.status,"draft");
 assert.deepEqual(chosen.lines.map(x=>[x.name,x.quantity,x.category]),[[variant,2,"bar"]]);
 ok(await addProduct(a,A,"Água"),"unbranded water in owner catalogue");
 const waterDraft=ok(await rpc(a,"itudoo_ai_create_market_draft",{...draftBody,p_request_id:randomUUID(),p_items:[{name:"Águas",quantity:2,unit:"unidades"}]}),"safe normalisation of a planned item");
 assert.equal(waterDraft.status,"draft"); assert.equal(waterDraft.lines[0].name,"Água"); assert.equal(Number(waterDraft.lines[0].quantity),2);
 const bodyWater={p_business_id:A,p_list_id:waterDraft.list_id,p_request_id:randomUUID(),p_before:waterDraft.lines,
  p_edits:[{operation:"subtract",name:"Águas",quantity:1}]};
 for(const user of [null,b,c,m])deny(await rpc(user,"itudoo_ai_edit_market_draft",bodyWater),"scoped edit denied");
 const less=ok(await rpc(a,"itudoo_ai_edit_market_draft",bodyWater),"owner edits same draft");
 assert.equal(less.status,"draft");assert.equal(less.list_id,waterDraft.list_id);assert.equal(less.lines[0].quantity,1);
 assert.equal(ok(await rpc(a,"itudoo_ai_edit_market_draft",bodyWater),"edit idempotency").lines[0].quantity,1);
 assert.equal(ok(await rpc(a,"itudoo_ai_edit_market_draft",{...bodyWater,p_request_id:randomUUID()}),"stale edit").status,"stale");
 assert.equal(ok(await rpc(a,"itudoo_ai_delete_market_draft",{p_business_id:A,p_list_id:waterDraft.list_id}),"remove water test draft").status,"deleted");
 assert.equal(ok(await rpc(a,"itudoo_ai_edit_market_draft",{...bodyWater,p_request_id:randomUUID()}),"cannot revive discarded draft").status,"unavailable");
 const draft=ok(await rpc(a,"itudoo_ai_create_market_draft",draftBody),"owner creates draft");assert.equal(draft.status,"draft");
 assert.equal(ok(await rpc(a,"itudoo_ai_create_market_draft",draftBody),"draft replay").list_id,draft.list_id);
 const market=u=>req(`/rest/v1/restaurant_market_lists?select=id,validated_at,purchase_id&business_id=eq.${A}&id=eq.${draft.list_id}`,{token:u?.token});
 assert.deepEqual(ok(await market(a),"A draft"),[{id:draft.list_id,validated_at:null,purchase_id:null}]);hidden(await market(b),"B draft denied");hidden(await market(c),"cashier draft denied");hidden(await market(m),"manager draft denied");
 for(const u of [b,c,m,null]){
  deny(await rpc(u,"itudoo_ai_create_market_draft",draftBody),"foreign draft create");
  deny(await rpc(u,"itudoo_ai_delete_market_draft",{p_business_id:A,p_list_id:draft.list_id}),"foreign draft delete");
 }
 assert.equal(ok(await rpc(a,"itudoo_ai_delete_market_draft",{p_business_id:A,p_list_id:draft.list_id}),"own draft delete").status,"deleted");
 assert.equal(ok(await rpc(a,"itudoo_ai_create_market_draft",draftBody),"discard replay").status,"discarded");
 rows=ok(await products(a,A),"draft does not change stock");assert.deepEqual([qty(rows,p1),qty(rows,p2)],[12,25]);
 sql(`UPDATE itudoo_ai_pilot_private.owners SET daily_limit_disabled=true WHERE business_id=:'ba';
 INSERT INTO itudoo_ai_pilot_private.monthly_policy(business_id,budget_micros,agent_micros,explain_summary_micros,preview_micros,transcribe_micros,realtime_micros)
 VALUES(:'ba',100,8,8,8,8,8);`,{ba:A});
 const quota=(u,bid,operation=null)=>rpc(u,"itudoo_ai_quota",{p_business_id:bid,p_operation:operation});
 assert.equal(ok(await quota(b,A,"agent"),"foreign quota is refused").allowed,false);
 assert.equal(ok(await quota(c,A,"agent"),"cashier quota is refused").allowed,false);
 deny(await quota(null,A,"agent"),"anonymous quota");
 for(let i=1;i<=12;i++){
  const r=ok(await quota(a,A,"agent"),"monthly reservation");
  assert.deepEqual([r.allowed,r.warning],[true,i>=10]);
 }
 assert.equal(ok(await quota(a,A,"agent"),"budget stop").reason,"monthly_budget");
 const pause=(u,bid,paused)=>rpc(u,"itudoo_ai_set_own_pause",{p_business_id:bid,p_paused:paused});
 deny(await pause(c,A,true),"cashier kill switch");
 assert.equal(ok(await pause(a,A,true),"owner pause"),true);
 assert.equal(ok(await quota(a,A,"agent"),"paused before upstream").reason,"paused");
 assert.equal(ok(await pause(a,A,false),"owner resume"),true);
 deny(await rpc(a,"itudoo_ai_pilot_access",{p_business_id:A,p_actor_id:a.id,p_reserve:true}),"legacy quota cannot be invoked by signed-in owner");
 assert.equal((await req("/rest/v1/monthly_policy?select=business_id",{token:a.token})).ok,false,"private budget table unreachable");
 console.log(full?"FULL_SCHEMA=true":"FULL_SCHEMA=false");
 console.log("PASS: GoTrue + JWTs normais, dois donos, gerente e caixa, isolamento HTTP, comprovativo só de leitura, reversão de lote, lote atómico, rascunho e orçamento mensal.");
}finally{
 // Audit records are append-only. The caller must drop the entire disposable
 // database after this run, not deactivate audit guards to delete fixtures.
 if(ids.length)console.log("Descarta toda a base isolada deste teste; o histórico não pode ser apagado por linha.");
}
