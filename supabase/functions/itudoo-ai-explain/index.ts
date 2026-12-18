import { AI_BUSINESS_ID } from "../_shared/itudoo-ai-scope.ts";

// The only active AI panel uses itudoo-ai-ledger. Old panels fall back to
// their existing local report. Never fetch report data or call a narrator.
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
export async function legacyExplanation(request: Request, get:(name:string)=>string|undefined, http:typeof fetch) {
  const reply = (status:number) => Response.json(null, { status, headers });
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST") return reply(405);
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return reply(401);
  const base = get("SUPABASE_URL"), anon = get("SUPABASE_ANON_KEY");
  if (!base || !anon) return reply(503);
  try {
    const {businessId} = await request.json();
    if (businessId !== AI_BUSINESS_ID) return reply(403);
    const check = await http(base+"/rest/v1/rpc/itudoo_ai_require_access", {
      method:"POST", headers:{Authorization:authorization,apikey:anon,"Content-Type":"application/json"},
      body:JSON.stringify({p_business_id:businessId}), signal:AbortSignal.timeout(5000),
    });
    return reply(check.ok ? 200 : 403);
  } catch {
    return reply(400);
  }
}
if (typeof Deno!=="undefined") Deno.serve(request=>legacyExplanation(request,name=>Deno.env.get(name),fetch));
