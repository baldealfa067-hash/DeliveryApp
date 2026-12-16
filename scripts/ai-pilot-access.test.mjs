import {PGlite} from "@electric-sql/pglite";
import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
const db=new PGlite();
try {
const own="00000000-0000-4000-a000-000000000001", other="00000000-0000-4000-a000-000000000002", restaurant="00000000-0000-4000-a000-000000000003";
await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
create table auth.users(id uuid primary key);
create table public.profiles(id uuid primary key,user_id uuid not null);
create function public.restaurant_business_day(timestamptz) returns date language sql stable as $$select (($1 at time zone 'Africa/Bissau')-interval '8 hours')::date$$;
insert into auth.users values ('${own}'),('${other}');
insert into public.profiles values ('${restaurant}','${own}');`);
const sql=await readFile("supabase/migrations/20261216175614_itudoo_ai_pilot_readonly.sql","utf8");
await db.exec(sql.slice(sql.indexOf("CREATE SCHEMA IF NOT EXISTS itudoo_ai_pilot_private")));
const access=async(actor,reserve)=> (await db.query("select public.itudoo_ai_pilot_access($1,$2,$3) as allowed",[restaurant,actor,reserve])).rows[0].allowed;
assert.equal(await access(own,false),false);
await db.query("insert into itudoo_ai_pilot_private.owners values ($1,$2,true)",[restaurant,own]);
await db.exec("set role authenticated");
await assert.rejects(()=>access(own,true),/permission denied/);
await db.exec("set role service_role");
assert.equal(await access(other,true),false);
assert.equal(await access(own,false),true);
for(let i=0;i<8;i++)assert.equal(await access(own,true),true);
assert.equal(await access(own,true),false);
await db.exec("reset role; update itudoo_ai_pilot_private.owners set enabled=false;");
assert.equal(await access(own,false),false);
console.log("Owner-only access, budget, revoke and browser denial verified.");
} finally { await db.close(); }
