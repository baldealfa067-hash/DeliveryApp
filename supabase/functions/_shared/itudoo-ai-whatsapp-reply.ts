import { resolveQuestion, type Topic } from "./itudoo-ai-conversation.ts";

const summaries = {
  sales: ["Vendas registadas", "recorded_sales", true],
  expenses: ["Despesas operacionais", "operational_expenses", true],
  stock: ["Produtos sem stock", "out_of_stock_products", false],
  suppliers: ["Dívida atual a fornecedores", "current_outstanding", true],
  customer_debt: ["Saldo atual a receber", "current_outstanding", true],
  employees: ["Salários pagos", "paid_in_period", true],
  cash: ["Recebimentos em dinheiro", "cash_receipts", true],
  profit: ["Margem bruta", "gross_profit", true],
} as const;

type Language = "pt" | "fr" | "en";
type Section = keyof typeof summaries;

const frenchLabels: Record<Section, string> = {
  sales: "Ventes enregistrées", expenses: "Dépenses opérationnelles", stock: "Produits en rupture de stock",
  suppliers: "Solde dû aux fournisseurs", customer_debt: "Solde à recevoir", employees: "Salaires versés",
  cash: "Encaissements en espèces", profit: "Marge brute",
};
const englishLabels: Record<Section, string> = {
  sales: "Recorded sales", expenses: "Operating expenses", stock: "Out-of-stock products",
  suppliers: "Outstanding supplier balance", customer_debt: "Outstanding receivables", employees: "Wages paid",
  cash: "Cash receipts", profit: "Gross profit",
};
const messages = {
  pt: { period: "Período", unavailable: "Por apurar", range: "a", help: "Olá! Pergunta-me sobre o teu restaurante. Por exemplo: «Quanto vendi hoje?», «Quanto gastei este mês?» ou «Como está o stock?»." },
  fr: { period: "Période", unavailable: "À déterminer", range: "au", help: "Bonjour ! Posez-moi une question sur votre restaurant. Par exemple : « Combien ai-je vendu aujourd’hui ? », « Quelles sont mes dépenses ce mois-ci ? » ou « Quels produits sont en rupture de stock ? »." },
  en: { period: "Period", unavailable: "Unavailable", range: "to", help: "Hello! Ask me about your restaurant. For example: “How much did I sell today?”, “What were my expenses this month?” or “Which products are out of stock?”." },
};

function detectLanguage(question: string): Language {
  const text = question.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (/\b(bonjour|salut|bonsoir|combien|hier|aujourd|cette|ce mois|depenses|ventes|vendu|quel\w*|fournisseurs|salaires|caisse|marge brute|rupture|rapport|amelior\w*|conseil\w*|recommand\w*)\b/.test(text)) return "fr";
  if (/\b(hello|hi|hey|how|what|which|yesterday|today|last|this|sales|sell|sold|spent|spend|expenses|suppliers|employees|cash|profit|summary|report|out of stock|suggest\w*|improv\w*|recommend\w*|advice)\b/.test(text)) return "en";
  return "pt";
}

type Metrics = Record<string, unknown>;

const stockAdvice = {
  pt: "Sugestão: revê os produtos em ruptura e prioriza a reposição dos mais vendidos.",
  fr: "Suggestion : vérifiez les produits en rupture et réapprovisionnez en priorité les meilleures ventes.",
  en: "Suggestion: review out-of-stock products and restock bestsellers first.",
};

function fallbackAdvice(data: Metrics, language: Language) {
  const stock = data.stock as Metrics | undefined;
  return typeof stock?.out_of_stock_products === "number" && stock.out_of_stock_products > 0
    ? stockAdvice[language] : undefined;
}
type Dependencies = {
  report: (phone: string, id: string, topic: Topic | "help" | null, from: string, to: string) => Promise<Metrics | null>;
  send: (phone: string, reply: string) => Promise<void>;
  now: () => Date;
  explain?: (phone: string, report: Metrics, language: Language) => Promise<string | undefined>;
};

function formatMetric(topic: keyof typeof summaries, report: Metrics, language: Language) {
  const [portugueseLabel, key, money] = summaries[topic];
  const label = language === "fr" ? frenchLabels[topic] : language === "en" ? englishLabels[topic] : portugueseLabel;
  const amount = report[key];
  const value = typeof amount === "number"
    ? new Intl.NumberFormat(language).format(amount) + (money ? " CFA" : "")
    : messages[language].unavailable;
  return `${label}: ${value}`;
}

export async function answerWhatsAppQuestion(
  id: string, phone: string, question: string, dependencies: Dependencies,
) {
  // The commercial day starts at 08:00 in Bissau (UTC).
  const day = new Date(dependencies.now().getTime() - 8 * 3_600_000).toISOString().slice(0, 10);
  const context = await dependencies.report(phone, id, null, day, day);
  if (!context) return;
  const selected = { topic: "all" as const, from: day, to: day };
  const previous = context.previous_topic;
  const intent = resolveQuestion(question, day, selected,
    typeof previous === "string" && (previous === "all" || Object.prototype.hasOwnProperty.call(summaries, previous))
      ? { ...selected, topic: previous as Topic } : undefined);
  const data = await dependencies.report(phone, id, intent?.topic ?? "help", intent?.from ?? day, intent?.to ?? day);
  if (!data) return;

  const language = detectLanguage(question);
  const copy = messages[language];
  if (!intent) {
    await dependencies.send(phone, copy.help);
    return;
  }
  const { topic, from, to } = intent;
  const lines = topic === "all"
    ? (Object.keys(summaries) as (keyof typeof summaries)[]).map((section) => {
      const metrics = data[section];
      return formatMetric(section, metrics && typeof metrics === "object" ? metrics as Metrics : {}, language);
    })
    : [formatMetric(topic, data, language)];
  const period = from === to ? from : `${from} ${copy.range} ${to}`;
  const explanation = await dependencies.explain?.(phone, topic === "all" ? data : { [topic]: data }, language)
    .catch(() => undefined) ?? (topic === "all" ? fallbackAdvice(data, language) : undefined);
  await dependencies.send(phone, ["iTudoo AI", `${copy.period}: ${period}`, ...lines, ...(explanation ? ["", explanation] : [])].join("\n"));
}
