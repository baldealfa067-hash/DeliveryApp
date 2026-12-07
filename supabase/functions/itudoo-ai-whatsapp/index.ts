import { handleWhatsAppWebhook } from "../_shared/itudoo-ai-whatsapp-webhook.ts";

Deno.serve((request) => handleWhatsAppWebhook(request, {
  verifyToken: Deno.env.get("ITUDOO_WHATSAPP_VERIFY_TOKEN") ?? "",
  appSecret: Deno.env.get("ITUDOO_WHATSAPP_APP_SECRET") ?? "",
  phoneNumberId: Deno.env.get("ITUDOO_WHATSAPP_PHONE_NUMBER_ID") ?? "",
  verifyPairing: async (messageId, phone, code) => {
    const base = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!base || !key) throw new Error("Supabase not configured");
    const result = await fetch(`${base}/rest/v1/rpc/itudoo_ai_verify_whatsapp_pairing`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_message_id: messageId, p_phone: phone, p_code: code }),
      signal: AbortSignal.timeout(5000),
    });
    if (!result.ok) throw new Error("Pairing unavailable");
  },
}));
