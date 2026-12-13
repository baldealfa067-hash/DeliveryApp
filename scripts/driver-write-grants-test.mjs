import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const actor = "00000000-0000-4000-8000-000000000065";
const sql = (name) => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
try {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.user', true), '')::uuid $$;
    CREATE TABLE public.drivers (
      user_id uuid PRIMARY KEY, fleet_id uuid, is_available boolean, updated_at timestamptz
    );
    INSERT INTO public.drivers VALUES ('${actor}', NULL, false, now());
    ALTER TABLE public.drivers ENABLE ROW LEVEL SECURITY;
    CREATE POLICY self_profile ON public.drivers USING (user_id = auth.uid());
    GRANT USAGE ON SCHEMA auth TO authenticated;
    GRANT SELECT, UPDATE, DELETE ON public.drivers TO authenticated;
    GRANT UPDATE (fleet_id) ON public.drivers TO authenticated;
    GRANT ALL ON public.drivers TO service_role;
  `);
  const base = await sql("20260829040000_driver_system.sql");
  const toggle = base.match(/CREATE OR REPLACE FUNCTION public\.toggle_driver_availability\(\)[\s\S]*?\n\$\$;/)[0];
  await db.exec(toggle);
  await db.exec("REVOKE EXECUTE ON FUNCTION public.toggle_driver_availability() FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.toggle_driver_availability() TO authenticated;");
  await db.exec(await sql("20261213152307_restrict_direct_driver_writes.sql"));

  const { rows: [p] } = await db.query(`
    SELECT has_table_privilege('authenticated', 'public.drivers', 'SELECT') AS can_read,
           has_table_privilege('authenticated', 'public.drivers', 'UPDATE') AS can_update,
           has_table_privilege('authenticated', 'public.drivers', 'DELETE') AS can_delete,
           has_column_privilege('authenticated', 'public.drivers', 'fleet_id', 'UPDATE') AS can_change_fleet,
           has_table_privilege('service_role', 'public.drivers', 'UPDATE') AS service_can_write,
           has_function_privilege('anon', 'public.toggle_driver_availability()', 'EXECUTE') AS anon_can_toggle
  `);
  assert.deepEqual(p, {
    can_read: true, can_update: false, can_delete: false, can_change_fleet: false,
    service_can_write: true, anon_can_toggle: false,
  });
  await db.exec("SET ROLE authenticated");
  await db.query("SELECT set_config('test.user', $1, false)", [actor]);
  const result = await db.query("SELECT public.toggle_driver_availability() AS active");
  assert.equal(result.rows[0].active, true, "the supported driver operation still works");
  assert.equal((await db.query("SELECT is_available FROM public.drivers")).rows[0].is_available, true);
  console.log("OK: direct driver writes are blocked; profile reads and authorized writes still work");
} finally {
  await db.close();
}
