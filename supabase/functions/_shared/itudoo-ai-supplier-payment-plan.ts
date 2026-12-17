export type SupplierPaymentProposal = { supplier: string; amount: number | null; method: "cash" | "orange_money" | null };
export const supplierPaymentPlannerInstructions = [
  "Choose supplier_payment_review only when the CURRENT owner explicitly asks to prepare recording an already-completed payment of an existing purchase debt to ONE named supplier. This is a review of a payment that has already happened, never a transfer, new purchase, invoice allocation, reimbursement, employee payroll, or multiple invoices; leave lines empty.",
  "For supplier_payment_review set authorization explicit, copy the entire current user request exactly as evidence, and copy the supplier name as written into supplier. If the supplier is missing, ask which supplier. Return purchase_total for an explicit exact whole FCFA payment amount and purchase_payment for explicitly stated cash or orange_money only; never derive either from a prior turn, photo, due balance, invoice price, or from unstated payment method. Leave unknowns null.",
  "Never claim a supplier payment was recorded. Without a clear current already-paid registration request, do not return supplier_payment_review. For actual transfers use unsupported and distinguish that the system can register a payment only once it was made.",
].join("\n");

const normalize = (value: string) => value.normalize("NFKD").replace(/\p{Diacritic}/gu,"").toLowerCase().trim().replace(/\s+/g," ");
const wordsOnly = (value: string) => normalize(value).replace(/[^\p{L}\p{N}]+/gu," ").trim();

export function safeSupplierPaymentProposal(plan: unknown, message: string, photo: boolean): SupplierPaymentProposal | null {
  if (photo || !plan || typeof plan !== "object" || !message) return null;
  const x = plan as Record<string, unknown>;
  if (x.intent !== "supplier_payment_review" || x.authorization !== "explicit" ||
      typeof x.evidence !== "string" || x.evidence.normalize("NFC") !== message.normalize("NFC") ||
      !Array.isArray(x.lines) || x.lines.length !== 0 ||
      typeof x.supplier !== "string" || x.supplier.trim().length < 1 || x.supplier.trim().length > 120 ||
      /[\p{Cc}\p{Cf}]/u.test(x.supplier)) return null;
  const supplier = x.supplier.trim();
  const req = normalize(message);
  if (/^(?:["'«“]|como\b|how\b|comment\b|se\b|si\b|if\b)/u.test(req) || req.includes("?") ||
      /\b(?:nao (?:pagu\w*|regist\w*|lanc\w*|grava\w*)|not (?:paid|record)|do not|did not pay|ne pas|pas paye|vou pagar|quero pagar|going to pay|will pay|vais payer|va payer|transferencia|transfer|virement|transfere|reembolso|refund|remboursement)\b/u.test(req)) return null;
  const encoded = wordsOnly(supplier);
  if (!encoded || !(" "+wordsOnly(message)+" ").includes(" "+encoded+" ")) return null;
  const paid = /\b(?:paguei|pagamos|pagou|ja pag[oa]|ja foi pag[oa]|pagamento (?:feito|efetuado|realizado)|pagamento (?:de \d[\d .]{0,24}(?:xof|fcfa|cfa)?\s+)?(?:que (?:eu )?)?(?:ja )?fiz|(?:already |just )?paid|payment (?:made|completed)|paye(?:e|es|s)?|paiement (?:effectue|realise))\b/u.test(req) &&
    !/\b(?:nao (?:o |a )?(?:fiz|foi feit[oa])|ainda nao (?:fiz|paguei))\b/u.test(req);
  if (!paid) return null;
  const amounts = [...req.matchAll(/(?<![\p{L}\p{N}.,-])(?:\d{1,3}(?:[ .]\d{3})+|\d+)(?![\p{L}\p{N}]|[.,]\d)/gu)]
    .map(m=>Number(m[0].replace(/[ .]/gu,"")));
  const amount = typeof x.purchase_total === "number" && Number.isSafeInteger(x.purchase_total) && x.purchase_total > 0
    && x.purchase_total <= 999999999999999 && new Set(amounts).size === 1 && amounts[0] === x.purchase_total ? x.purchase_total : null;
  const cash = /\b(?:dinheiro|numerario|cash|especes)\b/u.test(req), orange = /\borange[\s-]+money\b/u.test(req);
  const method = cash && !orange && x.purchase_payment==="cash" ? "cash" :
    orange && !cash && x.purchase_payment==="orange_money" ? "orange_money" : null;
  return { supplier, amount, method };
}
