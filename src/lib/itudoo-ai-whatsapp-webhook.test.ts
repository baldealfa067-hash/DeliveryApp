import { createHmac, webcrypto } from "node:crypto";
import { expect, it, vi } from "vitest";
import { handleWhatsAppWebhook } from "../../supabase/functions/_shared/itudoo-ai-whatsapp-webhook";

it("verifies Meta's callback challenge and accepts only signed pairing messages", async () => {
  vi.stubGlobal("crypto", webcrypto);
  try {
    const verifyPairing = vi.fn(async () => undefined);
    const options = { verifyToken: "local-verify", appSecret: "local-secret", phoneNumberId: "test", verifyPairing };
    const url = "https://example.test/webhook";
    const challenge = await handleWhatsAppWebhook(new Request(url + "?hub.mode=subscribe&hub.verify_token=local-verify&hub.challenge=123"), options);
    expect(await challenge.text()).toBe("123");
    expect((await handleWhatsAppWebhook(new Request(url + "?hub.mode=subscribe&hub.verify_token=bad&hub.challenge=123"), options)).status).toBe(403);
    const code = "a".repeat(32);
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: {
      metadata: { phone_number_id: "test" },
      messages: [{ type: "text", id: "wamid.test", from: "245955123456", timestamp: "1780000000", text: { body: "LIGAR " + code } }],
    } }] }] });
    const send = (signature: string) => handleWhatsAppWebhook(new Request(url, { method: "POST", body, headers: { "X-Hub-Signature-256": signature } }), options);
    expect((await send("sha256=" + "0".repeat(64))).status).toBe(403);
    expect(verifyPairing).not.toHaveBeenCalled();
    expect((await send("sha256=" + createHmac("sha256", options.appSecret).update(body).digest("hex"))).status).toBe(200);
    expect(verifyPairing).toHaveBeenCalledWith("wamid.test", "245955123456", code);
  } finally {
    vi.unstubAllGlobals();
  }
});
