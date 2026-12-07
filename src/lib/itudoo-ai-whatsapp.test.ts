import { createHmac, webcrypto } from "node:crypto";
import { expect, it, vi } from "vitest";
import { parseWhatsAppWebhook } from "../../supabase/functions/_shared/itudoo-ai-whatsapp";

it("checks the raw signature and extracts each message once for the configured account", async () => {
  vi.stubGlobal("crypto", webcrypto);
  try {
    const message = { type: "text", id: "wamid.test", from: "245955123456", timestamp: "1780000000", text: { body: "Como está o stock?" } };
    const raw = new TextEncoder().encode(JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [
      { field: "messages", value: { metadata: { phone_number_id: "valid" }, messages: [message, message] } },
      { field: "messages", value: { metadata: { phone_number_id: "other" }, messages: [{ ...message, id: "wamid.other" }] } },
    ] }] }));
    const signature = "sha256=" + createHmac("sha256", "local-test-secret").update(raw).digest("hex");
    expect(await parseWhatsAppWebhook(raw, signature, "local-test-secret", "valid")).toMatchObject([
      { messageId: "wamid.test", text: "Como está o stock?" },
    ]);
    expect(await parseWhatsAppWebhook(raw, signature, "wrong-secret", "valid")).toBeNull();
    const modified = new Uint8Array(raw);
    modified[5] ^= 1;
    expect(await parseWhatsAppWebhook(modified, signature, "local-test-secret", "valid")).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
