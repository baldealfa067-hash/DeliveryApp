export type Topic = "sales" | "expenses" | "stock" | "suppliers" | "customer_debt" | "employees" | "cash" | "profit" | "all";
export type QuestionIntent = { topic: Topic; from: string; to: string };

const topics: [Topic, RegExp][] = [
  ["suppliers", /\b(forneced\w*|supplier\w*|fourniss\w*|fornised\w*|compras)\b/],
  ["customer_debt", /\b(divid\w*|credit\w*|dette\w*|debt\w*|devem)\b/],
  ["employees", /\b(salari\w*|salair\w*|wages|funcion\w*|employ\w*)\b/],
  ["profit", /\b(lucr\w*|marg\w*|profit\w*|rentabil\w*)\b/],
  ["stock", /\b(stock|invent\w*|esgotad\w*)\b/],
  ["cash", /\b(caixa|caisse|cash|kaixa)\b/],
  ["expenses", /\b(despes\w*|expenses|depenses|spent|spend|gast\w*)\b/],
  ["sales", /\b(vend\w*|sales|sell|sold|vente\w*|benda\w*|bind\w*)\b/],
  ["all", /\b(relatorio|resumo|summary|negocio|rapport|full report|business|sugest\w*|suger\w*|melhor\w*|conselh\w*|amelior\w*|conseil\w*|recommand\w*|suggest\w*|improv\w*|recommend\w*|advice)\b/],
];
const dayMs = 86_400_000;
const toDay = (date: Date) => date.toISOString().slice(0, 10);

/** Periods use the authorized server or UI's Bissau business day. A question can only select a report and dates. */
export function resolveQuestion(text: string, today: string, selected: QuestionIntent, previous?: QuestionIntent): QuestionIntent | null {
  const question = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const date = new Date(`${today}T00:00:00Z`);
  const yesterday = toDay(new Date(date.getTime() - dayMs));
  const currentMonth = `${today.slice(0, 7)}-01`;
  let period: { from: string; to: string } | undefined;
  if (/\b(ontem|yesterday|hier|onti)\b/.test(question)) period = { from: yesterday, to: yesterday };
  else if (/\b(semana passada|last week|semaine derniere)\b/.test(question)) {
    const currentMonday = date.getTime() - ((date.getUTCDay() + 6) % 7) * dayMs;
    period = { from: toDay(new Date(currentMonday - 7 * dayMs)), to: toDay(new Date(currentMonday - dayMs)) };
  } else if (/\b(esta semana|this week|cette semaine)\b/.test(question)) {
    period = { from: toDay(new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * dayMs)), to: today };
  } else if (/\b(ultimos 7 dias|last 7 days|7 derniers jours)\b/.test(question)) {
    period = { from: toDay(new Date(date.getTime() - 6 * dayMs)), to: today };
  } else if (/\b(mes passado|last month|mois dernier)\b/.test(question)) {
    const end = toDay(new Date(Date.parse(currentMonth) - dayMs));
    period = { from: `${end.slice(0, 7)}-01`, to: end };
  } else if (/\b(este mes|neste mes|this month|ce mois(?:-ci)?)\b/.test(question)) period = { from: currentMonth, to: today };
  else if (/\b(hoje|today|aujourd['’]hui|oji)\b/.test(question)) period = { from: today, to: today };

  const topic = topics.find(([, match]) => match.test(question))?.[0] ?? (period ? previous?.topic : undefined);
  return topic ? { ...(period ?? selected), topic } : null;
}

/** Named queries must state the supplier explicitly; never guess who “este fornecedor” means. */
export function namedSupplier(question: string) {
  const raw = question.trim().replace(/\s+(?:ontem|hoje|esta semana|semana passada|este m[eê]s|m[eê]s passado|today|yesterday|this week|last week|this month|last month|hier|aujourd[’']hui|cette semaine|ce mois)\s*\??$/iu,"").replace(/[?!.]+$/,"");
  const match = raw.match(/\b(?:fornecedor|fournisseur|supplier)\s*[:“"«]?\s+(.+)$/iu) ??
    raw.match(/\b(?:pag[aá]mos|deve(?:mos)?)\s+(?:a|ao|à)\s+(.+)$/iu);
  const name = match?.[1]?.trim().replace(/^["“«:]+|["”»]+$/gu,"").trim();
  return name && name.length <= 120 ? name : undefined;
}

export function receiptMessage(text: string, attached: boolean, hasPending = false): "receipt" | "wait_for_photo" | "report" {
  if (attached) return "receipt";
  const value = text.normalize("NFD").replace(/\p{M}/gu, "").replace(/[’‘]/g,"'").toLowerCase();
  if (/\b(?:i will|i'll|can i|i want to|je vais|je veux|puis-je)\b.{0,32}\b(?:send|attach|upload|envoyer|joindre)\b.{0,40}\b(?:photo|receipt|invoice|recu|facture)\b/.test(value)) return "wait_for_photo";
  if (/\b(?:i bought|i've bought|i paid|i've paid|j'ai achete|j'ai paye|add to stock|record (?:this|an?|the) (?:purchase|expense)|ajout\w*.{0,22}stock|enregistr\w*.{0,22}(?:achat|depense))\b/.test(value)) return "receipt";
  if (/\b(vou|quero|posso|pretendo)(?:\s+|-(?:te|lhe)\s+)(?:te\s+|lhe\s+)?(?:mandar|enviar|anexar)\b/.test(value) &&
      /\b(foto|recibo|comprovativo|fatura|tal[aã]o)\b/.test(value)) return "wait_for_photo";
  if (/\b(comprei|paguei|regista|registe|lanca|lance|anota|entrada no stock|adiciona(?:r)?\b.{0,35}\b(?:stock|despesa|compra))\b/.test(value) &&
      !/^(?:ja\s+)?(?:quanto|quando|qual|quais|onde|ja pagamos)\b/.test(value.trim())) return "receipt";
  if (hasPending && !/^(?:quanto|quando|qual|quais|onde|ja pagamos|o que|mostra|consulta|how much|what|when|which|where|combien|quel|quand|ou se)\b/.test(value.trim())) return "receipt";
  return "report";
}

/** Explicit counts by product must never fall back to total sales. */
export function soldProductQuestion(text:string): string | null | undefined {
  const clean=text.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/[’]/g,"'")
    .replace(/[?!.]+$/,"").replace(/\b(?:hoje|ontem|esta semana|semana passada|este mes|mes passado|ultimos 7 dias|today|yesterday|this week|last week|this month|last month|last 7 days|aujourd'hui|hier|cette semaine|semaine derniere|ce mois|mois dernier)\b/g," ").replace(/\s+/g," ").trim();
  const before=clean.match(/^(?:quant[ao]s|combien de|how many)\s+(.+?)\s+(?:(?:e[ul]|nos)\s+)?(?:vendi|vende|vendeu|vendemos|(?:ai-je |avons-nous )?vendu(?:s|es)?|(?:did (?:i|we) )?sell|sold)(?:\s|$)/);
  const after=clean.match(/^quant[ao]s\s+(?:(?:eu|nos)\s+)?(?:vendi|vende|vendeu|vendemos)\s+(?:de\s+)?(.+)$/);
  if (!before && !after) return /^(?:quant[ao]s|how many|combien de)\b/.test(clean) && /\b(?:vendi|vende|vendeu|vendemos|sell|sold|vendu)\b/.test(clean) && !/\b(?:pedidos|commandes|orders)\b/.test(clean) ? null : undefined;
  const term=(before?.[1]??after?.[1]??"").replace(/^(?:de\s+|d'|des\s+|do\s+|da\s+)+/,"").replace(/^(?:garrafas?(?: de)?|bottles?(?: of)?|bouteilles?(?: de)?)\s+(?:d')?/,"").trim();
  if (/^(?:pedidos|orders|commandes)$/.test(term)) return undefined;
  if (!term || term.length>120 || /\b(?:garrafas|bottles|bouteilles)$/i.test(term)) return null;
  return /^(?:aguas|eaux|waters)$/.test(term)?({aguas:"agua",eaux:"eau",waters:"water"}[term]??term):term;
}
