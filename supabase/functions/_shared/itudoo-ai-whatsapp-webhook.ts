import { parseWhatsAppWebhook } from "./itudoo-ai-whatsapp.ts";

type Options = {
  verifyToken: string;
  appSecret: string;
  phoneNumberId: string;
  replyToQuestion?: (messageId: string, phone: string, question: string) => Promise<void>;
  verifyPairing: (messageId: string, phone: string, code: string) => Promise<void>;
};

async function readBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const buffer = new Uint8Array(262_144);
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return buffer.slice(0, size);
    if (size + value.byteLength > buffer.length) {
      await reader.cancel();
      return null;
    }
    buffer.set(value, size);
    size += value.byteLength;
  }
}

function equalToken(received: string, expected: string) {
  if (received.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= received.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export async function handleWhatsAppWebhook(request: Request, options: Options): Promise<Response> {
  if (!options.verifyToken || !options.appSecret || !options.phoneNumberId) return new Response(null, { status: 503 });
  if (request.method === "GET") {
    const query = new URL(request.url).searchParams;
    const challenge = query.get("hub.challenge");
    if (query.get("hub.mode") !== "subscribe" || !challenge || challenge.length > 256
      || !equalToken(query.get("hub.verify_token") ?? "", options.verifyToken)) return new Response(null, { status: 403 });
    return new Response(challenge, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
  try {
    const raw = await readBody(request);
    if (!raw) return new Response(null, { status: 413 });
    const messages = await parseWhatsAppWebhook(raw, request.headers.get("X-Hub-Signature-256"), options.appSecret, options.phoneNumberId);
    if (!messages) return new Response(null, { status: 403 });
    for (const message of messages) {
      const pairing = /^LIGAR ([0-9a-f]{32})$/i.exec(message.text);
      if (pairing) await options.verifyPairing(message.messageId, message.from, pairing[1].toLowerCase());
      else await options.replyToQuestion?.(message.messageId, message.from, message.text);
    }
    return new Response(null, { status: 200 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
