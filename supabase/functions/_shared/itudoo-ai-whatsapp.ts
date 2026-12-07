type InboundText = { messageId: string; from: string; phoneNumberId: string; sentAt: number; text: string };

function objects(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> =>
    item !== null && typeof item === "object" && !Array.isArray(item)) : [];
}

/** Validate the signature over the raw request bytes before reading contacts or messages. */
export async function parseWhatsAppWebhook(
  raw: Uint8Array<ArrayBuffer>, signature: string | null, appSecret: string, phoneNumberId: string,
): Promise<InboundText[] | null> {
  if (!appSecret || !phoneNumberId || raw.byteLength > 262_144 || !signature || !/^sha256=[0-9a-f]{64}$/i.test(signature)) return null;
  const encoded = signature.slice(7);
  const supplied = Uint8Array.from({ length: 32 }, (_, index) => Number.parseInt(encoded.slice(index * 2, index * 2 + 2), 16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  if (!await crypto.subtle.verify("HMAC", key, supplied, raw)) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    return null;
  }
  const [body] = objects([payload]);
  if (body?.object !== "whatsapp_business_account") return [];
  const messages = new Map<string, InboundText>();
  for (const entry of objects(body.entry)) {
    for (const change of objects(entry.changes)) {
      if (change.field !== "messages") continue;
      const [value] = objects([change.value]);
      const [metadata] = objects([value?.metadata]);
      if (metadata?.phone_number_id !== phoneNumberId) continue;
      for (const message of objects(value?.messages)) {
        const [text] = objects([message.text]);
        if (message.type !== "text" || typeof text?.body !== "string"
          || typeof message.id !== "string" || !/^wamid\.[A-Za-z0-9+/=_-]{1,250}$/.test(message.id)
          || typeof message.from !== "string" || !/^[1-9]\d{6,14}$/.test(message.from)
          || typeof message.timestamp !== "string" || !/^\d{1,12}$/.test(message.timestamp)) continue;
        const content = text.body.trim();
        if (!content || content.length > 1000 || messages.has(message.id)) continue;
        messages.set(message.id, { messageId: message.id, from: message.from, phoneNumberId,
          sentAt: Number(message.timestamp) * 1000, text: content });
      }
    }
  }
  return [...messages.values()];
}
