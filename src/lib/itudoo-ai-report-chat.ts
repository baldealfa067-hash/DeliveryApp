import type { AiLanguage } from "./itudoo-ai-pilot-locale";

export type ChatReport = { topic: string; data: Record<string, unknown>; supplierName?: string };

const languages = { pt: "pt-PT", fr: "fr-FR", en: "en-GB" } as const;

export function reportChatLead({ topic, data, supplierName }: ChatReport, language: AiLanguage): string | null {
  const strings = <T,>(pt: T, fr: T, en: T) => ({ pt, fr, en })[language];
  const number = (key: string) => typeof data[key] === "number" && Number.isFinite(data[key]) ? data[key] as number : null;
  const count = (value: number) => new Intl.NumberFormat(languages[language]).format(value);
  const money = (value: number) => count(value) + " FCFA";
  const orders = number("order_count"), sales = number("recorded_sales"), cash = number("cash_receipts");
  const stockouts = number("out_of_stock_products"), tracked = number("tracked_products");
  const debt = number("current_outstanding"), expenses = number("total_expenses") ?? number("operational_expenses");

  if (topic === "sales" && sales !== null) {
    if (orders === null) return strings(`Vendeste ${money(sales)} nesse período.`, `Tu as vendu pour ${money(sales)} sur cette période.`, `You recorded ${money(sales)} in sales during that period.`);
    const total = count(orders);
    return strings(
      `Vendeste ${money(sales)} em ${total} ${orders === 1 ? "pedido" : "pedidos"}.`,
      `Tu as vendu pour ${money(sales)} en ${total} ${orders === 1 ? "commande" : "commandes"}.`,
      `You recorded ${money(sales)} in sales from ${total} ${orders === 1 ? "order" : "orders"}.`,
    );
  }
  if (topic === "cash" && cash !== null) return strings(
    `Recebeste ${money(cash)} em dinheiro na tua sessão de caixa. Não é o saldo da gaveta.`,
    `Tu as encaissé ${money(cash)} en espèces dans ta session de caisse. Ce n’est pas le solde du tiroir.`,
    `You received ${money(cash)} in cash in your cashier session. This is not the cash drawer balance.`,
  );
  if (topic === "stock" && stockouts !== null) {
    if (tracked === 0) return strings("Ainda não há produtos com controlo de stock.", "Aucun article n’est suivi en stock pour le moment.", "No products are tracked in stock yet.");
    if (stockouts === 0) return strings("Nenhum produto com controlo de stock está esgotado.", "Aucun article suivi n’est en rupture de stock.", "No tracked products are out of stock.");
    const total = count(stockouts);
    return strings(
      `${total} ${stockouts === 1 ? "produto com controlo de stock está esgotado" : "produtos com controlo de stock estão esgotados"}.`,
      `${total} ${stockouts === 1 ? "article suivi est en rupture de stock" : "articles suivis sont en rupture de stock"}.`,
      `${total} tracked ${stockouts === 1 ? "product is" : "products are"} out of stock.`,
    );
  }
  if (topic === "customer_debt" && debt !== null) return strings(
    `Tens ${money(debt)} por receber de clientes neste momento.`,
    `Tes clients te doivent actuellement ${money(debt)}.`,
    `Customers currently owe you ${money(debt)}.`,
  );
  if (topic === "suppliers" && debt !== null) {
    if (supplierName && data.matched !== true) return null;
    const supplier = typeof data.supplier_name === "string" ? data.supplier_name : supplierName;
    if (supplier) return strings(`Tens ${money(debt)} por pagar a ${supplier} neste momento.`, `Tu dois actuellement ${money(debt)} à ${supplier}.`, `You currently owe ${money(debt)} to ${supplier}.`);
    return strings(`Tens ${money(debt)} por pagar a fornecedores neste momento.`, `Tu dois actuellement ${money(debt)} à tes fournisseurs.`, `You currently owe suppliers ${money(debt)}.`);
  }
  if (topic === "expenses" && expenses !== null) return number("total_expenses") !== null
    ? strings(`Foram registados ${money(expenses)} em despesas nesse período.`, `Les dépenses enregistrées sur cette période s’élèvent à ${money(expenses)}.`, `You recorded ${money(expenses)} in expenses during that period.`)
    : strings(`Foram registados ${money(expenses)} em despesas operacionais nesse período.`, `Les dépenses opérationnelles sur cette période s’élèvent à ${money(expenses)}.`, `You recorded ${money(expenses)} in operating expenses during that period.`);
  return null;
}
