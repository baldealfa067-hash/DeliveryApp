// Local, synthetic regression for the new migration (PGlite development dependency).
// The legacy status/dispatch functions are represented by their current authorization anchors,
// not by the full production logistics stack.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const uid = (n) => `625d61af-f539-4d4d-9122-${String(n).padStart(12,"0")}`;
const ids = { admin:uid(1), owner:uid(2), limited:uid(3), outside:uid(4), normal:uid(5), store:uid(10), other:uid(11), appId:uid(20), manual:uid(21), otherOrder:uid(22), orange:uid(23), takeaway:uid(24) };
const c = (value) => `'${value}'`;
const claims = async (user, role = "authenticated") => {
  await db.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub',${c(user)},false); SET ROLE ${role};`);
};
const q = async (sql) => (await db.query(sql)).rows;
const rejection = async (sql, message) => assert.rejects(() => db.exec(sql), message);
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA storage;
    GRANT USAGE ON SCHEMA auth,storage TO authenticated;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz,raw_app_meta_data jsonb);
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, user_id uuid, name text, profile_type text);
    CREATE TABLE public.user_roles(user_id uuid, role text);
    CREATE TABLE public.restaurant_team(user_id uuid PRIMARY KEY,business_id uuid);
    CREATE TABLE public.orders(id uuid PRIMARY KEY,business_id uuid,order_number integer,status text,
      consumption_option text,total numeric,payment_method text,payment_status text,created_at timestamptz,
      items jsonb,source text,payment_proof_url text);
    CREATE TABLE storage.objects(bucket_id text,name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON storage.objects TO authenticated;
    CREATE FUNCTION public.has_role(p_uid uuid,p_role text) RETURNS boolean LANGUAGE sql SECURITY DEFINER
      AS $$ SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=p_uid AND role=p_role) $$;
    CREATE FUNCTION public.is_business_owner(p_id uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER
      AS $$ SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_id AND user_id=auth.uid()) $$;
    CREATE FUNCTION public.has_restaurant_permission(p_id uuid,p_perm text) RETURNS boolean LANGUAGE sql SECURITY DEFINER
      AS $$ SELECT public.is_business_owner(p_id) $$;
    CREATE FUNCTION public.update_order_status(p_order_id uuid,p_new_status text,p_note text DEFAULT NULL,p_preparation_time integer DEFAULT NULL)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
    DECLARE v_business_id uuid; v_current_status text; v_consumption text; v_is_owner boolean;
    BEGIN
      SELECT business_id,status,consumption_option INTO v_business_id,v_current_status,v_consumption FROM public.orders WHERE id=p_order_id FOR UPDATE;
      v_is_owner := CASE WHEN p_new_status = 'cancelado'
      THEN coalesce(public.is_business_owner(v_business_id), false)
      ELSE public.has_restaurant_permission(v_business_id, 'orders') END;
      IF NOT v_is_owner OR v_is_owner IS NULL THEN RAISE EXCEPTION 'denied'; END IF;
      UPDATE public.orders SET status=p_new_status WHERE id=p_order_id;
    END $$;
    CREATE FUNCTION public.reoffer_delivery(p_order_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN
      IF auth.uid() IS NULL OR NOT (public.has_role(auth.uid(),'admin') OR EXISTS (
        SELECT 1 FROM public.orders o JOIN public.profiles p ON p.id = o.business_id
        WHERE o.id = p_order_id AND public.has_restaurant_permission(o.business_id, 'orders')
      )) THEN RAISE EXCEPTION 'denied'; END IF;
      RETURN '{"queued":true}'::jsonb;
    END $$;

    INSERT INTO auth.users VALUES
      ('${ids.admin}','admin@example.test',now(),'{}'), ('${ids.limited}','orders@example.test',now(),'{"itudoo_account":"orders_only"}'),
      ('${ids.owner}','owner@example.test',now(),'{}'), ('${ids.normal}','normal@example.test',now(),'{}');
    INSERT INTO public.user_roles VALUES ('${ids.admin}','admin'), ('${ids.limited}','client');
    INSERT INTO public.profiles VALUES ('${ids.store}','${ids.owner}','Restaurant A','business'), ('${ids.other}','${ids.outside}','Restaurant B','business');
    INSERT INTO public.orders VALUES
     ('${ids.appId}','${ids.store}',1,'novo','entrega',3000,'cash','pendente','2026-12-16 23:59Z','[{"name":"Arroz","qty":2,"notes":"private","price":1500}]','app',null),
     ('${ids.manual}','${ids.store}',2,'novo','entrega',3000,'cash','pendente','2026-12-16 23:59Z','[]','manual',null),
     ('${ids.otherOrder}','${ids.other}',3,'novo','entrega',3000,'online','pendente','2026-12-16 23:59Z','[]','app','some-other/path'),
     ('${ids.orange}','${ids.store}',4,'novo','entrega',3000,'online','pendente','2026-12-16 23:59Z','[]','app','customer/path'),
     ('${ids.takeaway}','${ids.store}',5,'pronto','para_levar',3000,'cash','pendente','2026-12-17 00:00Z','[]','app',null);
    INSERT INTO storage.objects VALUES ('comprovativos','customer/path'),('comprovativos','some-other/path'),('another-bucket','customer/path');
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/20261216160004_restaurant_online_accounts.sql",import.meta.url),"utf8"));
  const provision = (by, user) => `SELECT public.provision_restaurant_online_account(${c(by)},${c(ids.store)},${c(user)})`;
  const update = (id, status) => `SELECT public.update_order_status(${c(id)},${c(status)})`;
  await claims(ids.normal);
  await rejection(provision(ids.admin, ids.limited), /permission denied/);
  await rejection("SELECT public.admin_list_restaurant_online_accounts()",/Acesso negado/);
  await claims(ids.admin,"service_role");
  await rejection(provision(ids.owner,ids.limited), /Acesso negado/);
  await rejection(provision(ids.admin,ids.normal), /Conta ou restaurante inválido/);
  await q(provision(ids.admin,ids.limited));

  await claims(ids.limited);
  assert.deepEqual(await q("SELECT * FROM public.get_my_restaurant_online_account()"),[{business_name:"Restaurant A",active:true}]);
  const rows = await q("SELECT * FROM public.get_my_restaurant_online_orders('2026-12-16',0)");
  assert.deepEqual(new Set(rows.map((r) => r.id)),new Set([ids.appId,ids.orange]));
  assert.deepEqual(rows.find((r) => r.id===ids.appId).items,[{name:"Arroz",qty:2}]);
  assert(rows.every((r) => r.payment_proof_ref===null));
  assert.deepEqual(await q("SELECT name FROM storage.objects"),[{name:"customer/path"}]);
  await rejection("SELECT * FROM public.restaurant_online_accounts",/permission denied/);
  await rejection(`SELECT public.admin_set_restaurant_online_access('${ids.limited}',false)`,/Acesso negado/);
  for (const [id,s] of [[ids.manual,"confirmado"],[ids.otherOrder,"confirmado"],[ids.appId,"cancelado"],[ids.appId,"concluido"],[ids.orange,"confirmado"]]) {
    await rejection(update(id,s),/denied/);
  }
  await rejection(`SELECT public.review_restaurant_online_payment('${ids.otherOrder}','validado')`,/Pagamento indisponível/);
  await q(`SELECT public.review_restaurant_online_payment('${ids.orange}','validado')`);
  assert.deepEqual(await q("SELECT name FROM storage.objects"),[]);
  await q(update(ids.orange,"confirmado"));
  for (const s of ["confirmado","em_preparacao","pronto"]) await q(update(ids.appId,s));
  await rejection(update(ids.appId,"concluido"),/denied/);
  await q(update(ids.takeaway,"concluido"));
  await rejection(`SELECT public.reoffer_delivery('${ids.otherOrder}')`,/denied/);

  await db.exec(`RESET ROLE; UPDATE public.orders SET status='aguardando_motorista' WHERE id='${ids.appId}'; SET ROLE authenticated;`);
  assert.equal((await q(`SELECT public.reoffer_delivery('${ids.appId}') AS result`))[0].result.queued,true);

  await claims(ids.admin);
  assert.equal((await q("SELECT * FROM public.admin_list_restaurant_online_accounts()"))[0].email,"orders@example.test");
  await q(`SELECT public.admin_set_restaurant_online_access('${ids.limited}',false)`);
  await claims(ids.limited);
  assert.deepEqual(await q("SELECT * FROM public.get_my_restaurant_online_orders()"),[]);
  await rejection(`SELECT public.reoffer_delivery('${ids.appId}')`,/denied/);
  await db.exec("RESET ROLE");
  await rejection(`INSERT INTO public.restaurant_team VALUES ('${ids.limited}','${ids.store}')`,/reservada/);
  await claims(ids.owner);
  await q(update(ids.manual,"confirmado"));
  console.log("Accepted: admin provisioning, scoped read/update/proof/dispatch, revocation and existing owner access.");
} finally {
  await db.close();
}
