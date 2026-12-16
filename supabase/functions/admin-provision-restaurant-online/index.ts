const url = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json" },
});
const serviceHeaders = { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, "Content-Type": "application/json" };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: cors });
  if (request.method !== "POST") return json({ error: "invalid" }, 405);
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "forbidden" }, 401);
  try {
    const { businessId, email: rawEmail, password } = (await request.json().catch(() => null)) ?? {};
    const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
    if (typeof businessId !== "string" || !uuid.test(businessId)
      || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || email.endsWith("@deliveryapp.gw")
      || typeof password !== "string" || password.trim().length < 8
      || new TextEncoder().encode(password).length > 72) return json({ error: "invalid" }, 400);

    const caller = await fetch(`${url}/auth/v1/user`, { headers: { Authorization: authorization, apikey: anonKey } });
    if (!caller.ok) return json({ error: "forbidden" }, 401);
    const { id: adminId } = await caller.json();
    const role = new URLSearchParams({ select: "role", user_id: `eq.${adminId}`, role: "eq.admin", limit: "1" });
    const access = await fetch(`${url}/rest/v1/user_roles?${role}`, { headers: serviceHeaders });
    if (!access.ok) return json({ error: "failed" }, 502);
    if (!(await access.json()).length) return json({ error: "forbidden" }, 403);

    const filter = new URLSearchParams({ select: "id", id: `eq.${businessId}`, profile_type: "eq.business", limit: "1" });
    const place = await fetch(`${url}/rest/v1/profiles?${filter}`, { headers: serviceHeaders });
    if (!place.ok) return json({ error: "failed" }, 502);
    if (!(await place.json()).length) return json({ error: "invalid" }, 400);

    const creation = await fetch(`${url}/auth/v1/admin/users`, {
      method: "POST", headers: serviceHeaders,
      body: JSON.stringify({ email, password, email_confirm: true, app_metadata: { itudoo_account: "orders_only" } }),
    });
    const account = await creation.json().catch(() => null);
    if (!creation.ok) {
      const code = account?.error_code ?? account?.code;
      if (["email_exists", "user_already_exists"].includes(code)) return json({ error: "emailTaken" }, 409);
      if (code === "weak_password") return json({ error: "invalid" }, 400);
      return json({ error: "failed" }, 502);
    }
    if (typeof account?.id !== "string" || !uuid.test(account.id)) return json({ error: "uncertain" }, 502);

    const linked = await fetch(`${url}/rest/v1/rpc/provision_restaurant_online_account`, {
      method: "POST", headers: serviceHeaders,
      body: JSON.stringify({ p_admin_id: adminId, p_business_id: businessId, p_user_id: account.id }),
    });
    if (!linked.ok) {
      if (linked.status >= 400 && linked.status < 500) {
        const removed = await fetch(`${url}/auth/v1/admin/users/${account.id}`, { method: "DELETE", headers: serviceHeaders });
        if (removed.ok) return json({ error: "failed" }, 502);
      }
      return json({ error: "uncertain" }, 502);
    }
    return json({ ok: true });
  } catch {
    return json({ error: "uncertain" }, 502);
  }
});
