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
