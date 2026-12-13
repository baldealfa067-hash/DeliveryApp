const url = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json" },
});
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function recoveryAssurance(token: string, actor: string): "ready" | "sign_in_again" | "fresh_mfa_required" {
  // Only call after Auth has cryptographically validated this exact token.
  try {
    const [, payload] = token.split(".");
    const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    if (claims.sub !== actor || !Array.isArray(claims.amr)) return "sign_in_again";
    const now = Math.floor(Date.now() / 1000);
    const hasRecentMethod = (method: string) => claims.amr.some((entry: { method?: string; timestamp?: number }) =>
      entry?.method === method && typeof entry.timestamp === "number" &&
      entry.timestamp <= now + 30 && entry.timestamp >= now - 300);
    if (!hasRecentMethod("password")) return "sign_in_again";
    return claims.aal === "aal2" && hasRecentMethod("totp") ? "ready" : "fresh_mfa_required";
  } catch {
    return "sign_in_again";
  }
}

function newStaffPin(): string {
  const sample = new Uint32Array(1);
  // Rejection sampling gives each six-digit PIN the same probability.
  do { crypto.getRandomValues(sample); } while (sample[0] >= 4_294_000_000);
  return String(sample[0] % 1_000_000).padStart(6, "0");
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: cors });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const token = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return json({ error: "unauthorized" }, 401);

  try {
    const { businessId, memberId } = (await request.json().catch(() => null)) ?? {};
    if (typeof businessId !== "string" || typeof memberId !== "string" ||
        !uuid.test(businessId) || !uuid.test(memberId)) return json({ error: "invalid_request" }, 400);

    const auth = { Authorization: `Bearer ${token}`, apikey: anonKey, "Content-Type": "application/json" };
    const current = await fetch(`${url}/auth/v1/user`, { headers: auth });
    if (!current.ok) return json({ error: "unauthorized" }, 401);
    const actor = (await current.json()).id;
    if (typeof actor !== "string" || !uuid.test(actor)) return json({ error: "unauthorized" }, 401);

    const owner = await fetch(`${url}/rest/v1/rpc/is_business_owner`, {
      method: "POST", headers: auth, body: JSON.stringify({ p_business_id: businessId }),
    });
    if (!owner.ok || await owner.json() !== true) return json({ error: "forbidden" }, 403);
    const assurance = recoveryAssurance(token, actor);
    if (assurance !== "ready") return json({ error: assurance }, 403);
    if (actor === memberId) return json({ error: "forbidden" }, 403);

    const members = await fetch(
      `${url}/rest/v1/rpc/list_restaurant_team?user_id=eq.${memberId}&select=user_id,email,permissions`, {
        method: "POST", headers: auth, body: JSON.stringify({ p_business_id: businessId }),
      });
    if (!members.ok) return json({ error: "forbidden" }, 403);
    const found = await members.json();
    const member = Array.isArray(found) ? found.find((row) => row.user_id === memberId) : null;
    if (!member || !Array.isArray(member.permissions) || member.permissions.length === 0) {
      return json({ error: "forbidden" }, 403);
    }
    const phone = typeof member.email === "string"
      ? member.email.toLowerCase().match(/^r([1-9][0-9]{6,8})@deliveryapp\.gw$/)?.[1] : null;
    if (!phone) return json({ error: "email_recovery_required" }, 409);

    // Do not use a number, e-mail, account ID, or PIN supplied by the browser
    // as a credential. The account ID has been matched to the owner's team.
    const accountUrl = `${url}/auth/v1/admin/users/${memberId}`;
    const admin = { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, "Content-Type": "application/json" };
    const accountResponse = await fetch(accountUrl, { headers: admin });
    if (!accountResponse.ok) return json({ error: "recovery_unavailable" }, 502);
    const account = await accountResponse.json();
    if (account.id !== memberId || account.email?.toLowerCase() !== member.email.toLowerCase()) {
      return json({ error: "forbidden" }, 403);
    }
    const pin = newStaffPin();
    // Same credential representation as restaurant-create-staff and the staff login.
    const changed = await fetch(accountUrl, {
      method: "PUT", headers: admin, body: JSON.stringify({ password: `DgStaff1!${phone}:${pin}` }),
    });
    if (!changed.ok) return json({ error: "recovery_unavailable" }, 502);

    console.info(JSON.stringify({ event: "restaurant_staff_pin_reset", actor, businessId, memberId }));
    return json({ pin });
  } catch {
    return json({ error: "recovery_unavailable" }, 502);
  }
});
