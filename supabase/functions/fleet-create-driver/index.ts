const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const SALT = "deliveryapp:client:v1";
const EMAIL_DOMAIN = "deliveryapp.gw";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

/** Espelha normalizePhone() de src/lib/clientAuth.ts. */
function normalizePhone(raw: string): string {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.startsWith("00245")) d = d.slice(5);
  else if (d.length === 12 && d.startsWith("245")) d = d.slice(3);
  return d.replace(/^0+/, "");
}

/** Espelha derivePassword() de src/lib/clientAuth.ts. */
async function derivePassword(phone: string, pin: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${SALT}|${normalizePhone(phone)}|${pin}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `Dg1!${hex.slice(0, 40)}`;
}

const clientEmail = (phone: string) => `c${normalizePhone(phone)}@${EMAIL_DOMAIN}`;

/** PIN de 4 digitos com aleatoriedade criptografica, nao Math.random(). */
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Sem sessão" }, 401);

  // Cabecalhos que actuam COMO QUEM CHAMA: o RLS aplica-se normalmente.
  const comoChamador = { Authorization: auth, apikey: ANON_KEY, "Content-Type": "application/json" };

  let corpo: { name?: string; phone?: string; vehicleType?: string; pin?: string };
  try {
    corpo = await req.json();
  } catch {
    return json({ error: "Corpo inválido" }, 400);
  }

  const pin = corpo?.pin;
  if (typeof pin !== "string" || !/^\d{4}$/.test(pin)) return json({ error: "O PIN deve ter 4 dígitos" }, 400);
  const nome = (corpo.name ?? "").trim();
  const telefone = normalizePhone(corpo.phone ?? "");
  const veiculo = (corpo.vehicleType ?? "moto").trim() || "moto";

  if (!nome) return json({ error: "Nome obrigatório" }, 400);
  if (telefone.length < 7 || telefone.length > 9) {
    return json({ error: "Telefone inválido" }, 400);
  }
  if (!["moto", "bicicleta", "carro", "pe"].includes(veiculo)) {
    return json({ error: "Tipo de veículo inválido" }, 400);
  }

  // ── 1. Quem chama? ───────────────────────────────────────────────────────
  const rUser = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: comoChamador });
  if (!rUser.ok) return json({ error: "Sessão inválida" }, 401);
  const utilizador = await rUser.json();
  if (!utilizador?.id) return json({ error: "Sessão inválida" }, 401);

  // ── 2. É dono de uma frota? ──────────────────────────────────────────────
  // Consultado com o JWT do chamador: se o RLS não deixar ver a linha, não há
  // frota para efeitos desta chamada. Nada é criado antes desta verificação.
  const rFrota = await fetch(
    `${SUPABASE_URL}/rest/v1/fleets?owner_user_id=eq.${utilizador.id}&is_active=eq.true&select=id&limit=1`,
    { headers: comoChamador },
  );
  if (!rFrota.ok) return json({ error: "Não foi possível confirmar a frota" }, 500);
  const frotas = await rFrota.json();
  if (!Array.isArray(frotas) || frotas.length === 0) {
    return json({ error: "Só o dono de uma frota pode criar motoristas" }, 403);
  }

  const email = clientEmail(telefone);

  const password = await derivePassword(telefone, pin);
  const adminHeaders = { Authorization: `Bearer ${SERVICE_ROLE}`, apikey: SERVICE_ROLE, "Content-Type": "application/json" };
  const created = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { name: nome, phone: telefone } }),
  });
  const account = await created.json().catch(() => null);
  if (!created.ok || !account?.id) {
    const code = account?.error_code ?? account?.code;
    if (code === "email_exists" || code === "user_already_exists") {
      return json({ error: "Já existe uma conta com este telefone. Contacta a administração para associar essa conta." }, 409);
    }
    return json({ error: "Não foi possível criar a conta do motorista" }, 502);
  }
  const attached = await fetch(`${SUPABASE_URL}/rest/v1/rpc/attach_new_fleet_driver`, {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({ p_owner: utilizador.id, p_user: account.id, p_phone: telefone, p_name: nome, p_vehicle: veiculo }),
  });
  if (!attached.ok) {
    if (attached.status >= 400 && attached.status < 500) {
      await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(account.id)}`, {
        method: "DELETE", headers: adminHeaders,
      });
    }
    return json({ error: "Não foi possível associar o motorista à frota" }, 502);
  }
  return json({ driverId: await attached.json(), pin, jaTinhaConta: false, telefone });
});
