import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const key = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const [owner, admin, stranger, business, beauty] = [1, 2, 3, 4, 5].map(key);
const claim = async ({ user = owner, aal = "aal2", passwordAge = 10, totpAge = 10, role = "authenticated" } = {}) => {
  const time = Math.floor(Date.now() / 1000);
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({
    sub: user, role, aal, amr: [{ method: "password", timestamp: time - passwordAge },
      { method: "totp", timestamp: time - totpAge }],
  })]);
};
const write = (code, id = business) => db.query("update public.profiles set merchant_code=$1 where id=$2", [code,id]);

try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
      $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true),'')::jsonb,'{}'::jsonb) $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT (auth.jwt()->>'sub')::uuid $$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY,user_id uuid,profile_type text,name text,
      merchant_code text,payment_number text,orange_money_method text);
    CREATE TABLE public.notifications(user_id uuid,type text,title text,body text,link text);
    INSERT INTO public.profiles VALUES ('${business}','${owner}','business','Fixture','ORIGINAL',null,'codigo'),
      ('${beauty}','${owner}','beauty','Beauty','UNCHANGED',null,'codigo');
    ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
    CREATE POLICY visible_profiles ON public.profiles FOR SELECT TO authenticated USING (true);
    CREATE POLICY owner_edit ON public.profiles FOR UPDATE TO authenticated
      USING (user_id=auth.uid() OR auth.uid()='${admin}') WITH CHECK (user_id=auth.uid() OR auth.uid()='${admin}');
    GRANT USAGE ON SCHEMA auth TO authenticated;
    GRANT SELECT, UPDATE ON public.profiles TO authenticated, service_role;
    CREATE POLICY service_profiles ON public.profiles FOR ALL TO service_role USING (true) WITH CHECK(true);
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/20261213154207_protect_restaurant_orange_money_destination.sql", import.meta.url), "utf8"));
  assert.equal((await db.query("select count(*)::int as count from public.notifications")).rows[0].count, 0);
  await db.exec("SET ROLE authenticated");
  await claim({ aal: "aal1" });
  await db.query("update public.profiles set name='New name' where id=$1", [business]);
  await write("ORIGINAL");
  await assert.rejects(write("BLOCKED-AAL1"), /orange_money_confirmation_required/);
  await claim({ passwordAge: 360 });
  await assert.rejects(write("BLOCKED-PASSWORD"), /orange_money_confirmation_required/);
  await claim({ totpAge: 360 });
  await assert.rejects(write("BLOCKED-TOTP"), /orange_money_confirmation_required/);
  await claim({ user: stranger });
  assert.equal((await write("BLOCKED-UNRELATED")).affectedRows, 0);
  await db.exec("RESET ROLE; SET ROLE service_role");
  await claim({ user: owner, role: "service_role" });
  await assert.rejects(write("BLOCKED-SERVICE"), /orange_money_confirmation_required/);
  await db.exec("RESET ROLE; SET ROLE authenticated");
  await claim({ aal: "aal1" });
  assert.equal((await write("BEAUTY-ONLY", beauty)).affectedRows, 1);
  await claim();
  assert.equal((await write("OWNER-APPROVED")).affectedRows, 1);
  await claim({ user: admin });
  await db.query("update public.profiles set payment_number='TEST-PHONE', orange_money_method='numero' where id=$1", [business]);
  await db.exec("RESET ROLE");
  const alerts = (await db.query("select * from public.notifications")).rows;
  assert.equal(alerts.length, 2);
  for (const row of alerts) {
    assert.equal(row.user_id, owner);
    assert.equal(row.type, "orange_money_changed");
    assert(!JSON.stringify(row).includes("OWNER-APPROVED") && !JSON.stringify(row).includes("TEST-PHONE"));
  }
  console.log("OK: restaurant payment guard, role separation, fresh MFA, and two private alerts with no payment details");
} finally { await db.close(); }
