import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const [manager, driver, otherManager, fleet, otherFleet, origin, dest, unknown, newFleet, newManager] =
  Array.from({ length: 10 }, (_, i) => "00000000-0000-4000-8000-" + String(i + 1).padStart(12, "0"));
const val = async (q, p = []) => Object.values((await db.query(q, p)).rows[0])[0];
const actor = async id => {
  await db.exec("reset role");
  await db.query("select set_config('test.uid',$1,false)", [id]);
  await db.exec("set role authenticated");
};
const list = () => val("select list_fleet_shared_route_prices()");
const bairros = () => val("select list_fleet_route_bairros()");
const save = (o, d, p) => db.query("select save_fleet_shared_route_price($1,$2,$3)", [o,d,p]);
const active = (o, d, p) => db.query("select set_fleet_shared_route_active($1,$2,$3)", [o,d,p]);
const add = name => val("select add_fleet_route_bairro($1)", [name]);
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
    $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
    CREATE TABLE fleets(id uuid PRIMARY KEY, owner_user_id uuid NOT NULL UNIQUE, is_active boolean NOT NULL, name text DEFAULT 'Frota');
    CREATE TABLE bairros(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE);
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/20261215114200_fleet_shared_route_prices.sql", import.meta.url), "utf8"));
  await db.query("INSERT INTO fleets(id,owner_user_id,is_active) VALUES ($1,$2,true),($3,$4,true)", [fleet,manager,otherFleet,otherManager]);
  await db.query("INSERT INTO bairros VALUES ($1,'Bandim'),($2,'Antula')", [origin,dest]);
  assert.equal(await val("SELECT has_function_privilege('anon','list_fleet_shared_route_prices()','execute')"),false);
  await actor(manager);
  assert.deepEqual(await list(), {can_manage:true,routes:[]});
  assert.deepEqual((await bairros()).map(x=>x.name),["Antula","Bandim"]);
  await save(origin,dest,1000);
  await save(dest,origin,1200);
  await save(origin,origin,500);
  await assert.rejects(save(origin,dest,0), {code:"22023"});
  await assert.rejects(save(origin,unknown,1000), {code:"23503"});
  await active(origin,dest,false);
  await save(origin,dest,1500);
  const route = (await list()).routes.find(r=>r.origin_bairro_id===origin && r.destination_bairro_id===dest);
  assert.equal(route.price_cfa,1500);
  assert.equal(route.is_active,false);
  assert.equal((await list()).routes.length,3);
  assert.equal(await add("  anTULA   "),dest);
  const bairro = await add("Bairro   Novo");
  assert.equal(await add("bairro novo"),bairro);
  await save(bairro,dest,1600);
  assert.equal((await bairros()).find(b=>b.id===bairro).name,"Bairro Novo");
  await assert.rejects(db.exec("SELECT * FROM fleet_route_prices"),{code:"42501"});
  await assert.rejects(db.exec("SELECT * FROM fleet_route_bairros"),{code:"42501"});

  await actor(otherManager);
  assert.deepEqual(await list(),{can_manage:true,routes:[]});
  assert.equal((await bairros()).some(b=>b.id===bairro),false);
  await assert.rejects(save(bairro,dest,1000),{code:"23503"});
  await save(dest,origin,2100);
  assert.equal((await list()).routes[0].price_cfa,2100);

  await actor(driver);
  assert.deepEqual(await list(),{can_manage:false,routes:[]});
  await assert.rejects(save(origin,dest,1300),{code:"42501"});
  await assert.rejects(active(origin,dest,true),{code:"42501"});
  await assert.rejects(add("Outro"),{code:"42501"});
  await assert.rejects(bairros(),{code:"42501"});

  await db.exec("RESET ROLE");
  assert.equal(await val("SELECT count(*)::int FROM bairros WHERE name='Bairro Novo'"),0);

  await db.query("INSERT INTO fleets(id,owner_user_id,is_active) VALUES ($1,$2,true)",[newFleet,newManager]);
  await actor(newManager);
  assert.deepEqual(await list(),{can_manage:true,routes:[]});
  await save(dest,origin,2500);
  await db.exec("RESET ROLE");
  await db.query("UPDATE fleets SET is_active=false WHERE id=$1",[otherFleet]);
  await actor(otherManager);
  assert.equal((await list()).can_manage,false);
  console.log("OK: frotas novas e existentes, tabelas e bairros isolados, preços direcionais e permissões.");
} finally { await db.close(); }
