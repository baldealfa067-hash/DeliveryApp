import { createGroqNarrator } from "../_shared/itudoo-ai-groq.ts";
import { explainReport } from "../_shared/itudoo-ai-provider.ts";
import { handleWhatsAppWebhook } from "../_shared/itudoo-ai-whatsapp-webhook.ts";
import { answerWhatsAppQuestion } from "../_shared/itudoo-ai-whatsapp-reply.ts";

async function rpc(name: string, args: Record<string, unknown>) {
  const base = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !key) throw new Error("Supabase not configured");
  const result = await fetch(`${base}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(5000),
  });
  if (!result.ok) throw new Error("WhatsApp database request failed");
  return result;
}

Deno.serve((request) => {
  const phoneNumberId = Deno.env.get("ITUDOO_WHATSAPP_PHONE_NUMBER_ID") ?? "";
  const groqKey = Deno.env.get("GROQ_API_KEY");
  const groqModel = Deno.env.get("ITUDOO_GROQ_MODEL") ?? "llama-3.3-70b-versatile";
  const accessToken = Deno.env.get("ITUDOO_WHATSAPP_ACCESS_TOKEN");
  // The Meta test allowlist can use a different representation of the same
  // verified number. Scope an explicitly verified alias to this test sender.
  const testRecipient = /^([1-9]\d{6,14}):([1-9]\d{6,14})$/.exec(
    Deno.env.get("ITUDOO_WHATSAPP_TEST_RECIPIENT") ?? "",
  );
  return handleWhatsAppWebhook(request, {
    verifyToken: Deno.env.get("ITUDOO_WHATSAPP_VERIFY_TOKEN") ?? "",
    appSecret: Deno.env.get("ITUDOO_WHATSAPP_APP_SECRET") ?? "",
    phoneNumberId,
    verifyPairing: async (messageId, phone, code) => {
      await rpc("itudoo_ai_verify_whatsapp_pairing", { p_message_id: messageId, p_phone: phone, p_code: code });
    },
    replyToQuestion: accessToken ? async (id, phone, question) => {
      await answerWhatsAppQuestion(id, phone, question, {
        now: () => new Date(),
        explain: groqKey ? async (from, report, language) => {
          const quota = await rpc("itudoo_ai_whatsapp_reserve_provider_request", { p_phone: from });
          if (await quota.json() !== true) return;
          const answer = await explainReport(report, language, createGroqNarrator(groqKey, groqModel));
          return answer.mode === "provider" ? answer.text : undefined;
        } : undefined,
        report: async (from, messageId, topic, start, end) => {
          const response = await rpc("itudoo_ai_whatsapp_reply_report", {
            p_phone: from, p_message_id: messageId, p_topic: topic, p_from: start, p_to: end,
          });
          return response.json();
        },
        send: async (to, body) => {
          const recipient = phoneNumberId === "1399275196611754" && testRecipient?.[1] === to
            ? testRecipient[2] : to;
          const response = await fetch(`https://graph.facebook.com/v25.0/${phoneNumberId}/messages`, {
            method: "POST",
            headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
            body: JSON.stringify({ messaging_product: "whatsapp", to: recipient, type: "text", text: { body } }),
            signal: AbortSignal.timeout(5000),
          });
          if (!response.ok) {
            const failure = await response.json().catch(() => null);
            const code = failure?.error?.code;
            const subcode = failure?.error?.error_subcode;
            console.error("WhatsApp reply rejected", response.status,
              Number.isInteger(code) ? code : null, Number.isInteger(subcode) ? subcode : null);
            throw new Error("WhatsApp reply failed");
          }
        },
      });
    } : undefined,
  });
});
