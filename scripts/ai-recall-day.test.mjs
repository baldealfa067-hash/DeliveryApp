import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
const read = name => readFileSync(new URL("../supabase/migrations/" + name, import.meta.url),"utf8");
const guards=read("20261218030900_itudoo_ai_ak_house_only.sql").split("-- Preserve signatures")[0];
const archive=read("20261218031000_itudoo_ai_history.sql").split("-- Immutable evidence")[0];
const stock=read("20261216221518_itudoo_ai_stock_batches.sql");
const fn=name=>stock.match(new RegExp(`CREATE FUNCTION itudoo_ai_pilot_private\\.${name}\\([\\s\\S]*?\\$\\$;`))[0];
const house="68acd885-2cde-44c9-b174-2525a9091b7d", other="11111111-1111-1111-1111-111111111111";
const a="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", b="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
test("recall filters by opt-in, authenticated owner, restaurant, retention, civil date and completed text pair",async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
   CREATE SCHEMA auth; CREATE SCHEMA itudoo_ai_pilot_private;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
   CREATE TABLE public.profiles(id uuid PRIMARY KEY,user_id uuid);
   CREATE FUNCTION public.is_business_owner(venue uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
    SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=venue AND user_id=auth.uid()) $$;
   CREATE TABLE itudoo_ai_pilot_private.owners(business_id uuid,owner_id uuid,enabled boolean,phase1_enabled boolean);
   INSERT INTO public.profiles VALUES ('${house}','${a}'),('${other}','${b}');
   INSERT INTO itudoo_ai_pilot_private.owners VALUES ('${house}','${a}',true,true),('${other}','${b}',true,true);
  `);
  await db.exec(guards+archive+fn("require_stock_batch_owner")+fn("require_phase1_owner"));
  await db.exec(read("20261218213402_itudoo_ai_recall_day.sql"));
  const add=async (owner,business,role,content,days,req, hour=7)=>{
   await db.query("INSERT INTO itudoo_ai_pilot_private.ai_threads(business_id,owner_id,id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",[business,owner,owner]);
   await db.query(`INSERT INTO itudoo_ai_pilot_private.ai_messages(business_id,owner_id,thread_id,request_id,role,content,locale,at)
   VALUES ($1,$2,$2,$3,$4,$5,'pt',(((now() AT TIME ZONE 'Africa/Bissau')::date - $6::int)::timestamp + $7::int * interval '1 hour') AT TIME ZONE 'Africa/Bissau')`,[business,owner,req,role,content,days,hour]);
  };
  const addPair=async(owner,business,days,num)=>{const req=`12121212-1212-1212-1212-${String(num).padStart(12,"0")}`;await add(owner,business,"user",`Q${num}`,days,req);await add(owner,business,"assistant",`A${num}`,days,req);};
  for(let i=1;i<=5;i++)await addPair(a,house,2,i);
  await addPair(a,house,31,6);
  await addPair(a,house,1,7);
  await addPair(b,house,2,8);
  await addPair(b,other,2,9);
  await add(a,house,"tool","stock",2,"12121212-1212-1212-1212-000000000010");
  await add(a,house,"user","sem resposta",2,"12121212-1212-1212-1212-000000000011");
  const role=async (as,actor)=>db.exec(`RESET ROLE; SET ROLE ${as}; SELECT set_config('request.jwt.claim.sub','${actor}',false)`);
  const call=async (biz=house,days=2)=>(await db.query("SELECT public.itudoo_ai_recall_day($1,(now() AT TIME ZONE 'Africa/Bissau')::date-$2::int) AS data",[biz,days])).rows[0].data;
  await role("authenticated",a);
  assert.deepEqual(await call(),{enabled:false});
  await db.exec("RESET ROLE; UPDATE itudoo_ai_pilot_private.owners SET history_enabled=true");
  await role("authenticated",a);
  const expected={enabled:true,items:[2,3,4,5].map(n=>({question:`Q${n}`,answer:`A${n}`}))};
  assert.deepEqual(await call(),expected);
  assert.deepEqual(await call(),expected);
  assert.deepEqual(await call(house,31),{enabled:true,items:[]});
  assert.deepEqual(await call(house,-1),{enabled:true,items:[]});
  await assert.rejects(call(other),{code:"42501"});
  await role("authenticated",b);
  await assert.rejects(call(),{code:"42501"});
  await assert.rejects(call(other),{code:"42501"});
  for(const as of ["anon","service_role"]){await role(as,"");await assert.rejects(call(),{code:"42501"});}
  await db.exec(`RESET ROLE; UPDATE itudoo_ai_pilot_private.owners SET phase1_enabled=false WHERE owner_id='${a}'`);
  await role("authenticated",a);
  await assert.rejects(call(),{code:"42501"});
 }finally{await db.close();}
});
