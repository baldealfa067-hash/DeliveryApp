import { createGroqNarrator } from "../_shared/itudoo-ai-groq.ts";
import { explainReport } from "../_shared/itudoo-ai-provider.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reports = {
  stock: "itudoo_ai_stock_summary",
  suppliers: "itudoo_ai_supplier_summary",
  customer_debt: "itudoo_ai_customer_debt_summary",
  employees: "itudoo_ai_employee_summary",
  cash: "itudoo_ai_cash_summary",
  profit: "itudoo_ai_profit_summary",
  all: "itudoo_ai_business_report",
};

Deno.serve(async (request) => {
  const json = (value: unknown, status = 200) => Response.json(value, { status, headers: cors });
  if (request.method === "OPTIONS") return new Response(null, { headers: cors });
  if (request.method !== "POST") return json(null, 405);

  const base = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const groqKey = Deno.env.get("GROQ_API_KEY");
  const bearer = request.headers.get("Authorization");
  if (!bearer?.startsWith("Bearer ")) return json(null, 401);
  if (!base || !anon || !service || !groqKey) return json(null);

  const rpc = async (name: string, args: Record<string, unknown>, privileged = false) => {
    const response = await fetch(`${base}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        apikey: privileged ? service : anon,
        Authorization: privileged ? `Bearer ${service}` : bearer,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(5000),
    });
    return response.ok ? response.json() : null;
  };

  try {
    const { businessId, topic, from, to, locale } = await request.json();
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (typeof businessId !== "string" || !/^[\da-f-]{36}$/i.test(businessId)
      || typeof from !== "string" || !day.test(from) || typeof to !== "string" || !day.test(to)
      || typeof topic !== "string"
      || !(topic === "sales" || topic === "expenses" || Object.hasOwn(reports, topic))) return json(null, 400);

    const identity = { p_business_id: businessId };
    if (await rpc("is_business_owner", identity) !== true) return json(null, 403);
    if (await rpc("itudoo_ai_reserve_provider_request", identity, true) !== true) return json(null);

    let report;
    if (topic === "sales") {
      report = await rpc("itudoo_ai_sales_summary", {
        ...identity, p_start_at: `${from}T08:00:00Z`,
        p_end_at: new Date(Date.parse(`${to}T08:00:00Z`) + 86_400_000).toISOString(),
      });
    } else if (topic === "expenses") {
      report = await rpc("itudoo_ai_expenses_summary", { ...identity, p_start_date: from, p_end_date: to });
    } else {
      report = await rpc(reports[topic as keyof typeof reports],
        topic === "stock" ? identity : { ...identity, p_from: from, p_to: to });
    }
    if (!report) return json(null);
    const answer = await explainReport(topic === "all" ? report : { [topic]: report },
      typeof locale === "string" ? locale : "pt",
      createGroqNarrator(groqKey, Deno.env.get("ITUDOO_GROQ_MODEL") ?? "llama-3.3-70b-versatile"));
    return json(answer.mode === "provider" ? { text: answer.text } : null);
  } catch {
    return json(null);
  }
});
