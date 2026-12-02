/** Converts an order contact to WhatsApp's international, digits-only format. */
export function whatsappNumber(raw: string): string | null {
  const compact = raw.trim().replace(/[\s().-]/g, "");
  const explicitPrefix = compact.startsWith("+") || compact.startsWith("00");
  const digits = explicitPrefix ? compact.replace(/^(?:\+|00)/, "") : compact;

  if (explicitPrefix) return /^[1-9]\d{6,14}$/.test(digits) ? digits : null;
  if (/^245\d{7,9}$/.test(digits)) return digits;

  const national = digits.replace(/^0/, "");
  return /^[1-9]\d{6,8}$/.test(national) ? `245${national}` : null;
}
