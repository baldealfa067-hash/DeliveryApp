type Metric = number | null;

const allowedMetrics: Record<string, readonly string[]> = {
  sales: ["recorded_sales", "order_count", "manual_sales", "online_sales"],
  previous_sales: ["recorded_sales", "order_count"],
  expenses: ["operational_expenses", "personal_expenses", "withdrawals", "previous_operational_expenses"],
  stock: ["tracked_products", "out_of_stock_products", "known_inventory_value"],
  suppliers: ["purchases_total", "payments_in_period", "current_outstanding"],
  customer_debt: ["credit_sales", "payments_in_period", "current_outstanding", "current_overdue"],
  employees: ["employee_count", "paid_in_period", "pending_registered_payroll"],
  cash: ["cash_receipts", "orange_money_receipts", "cash_difference", "closed_days"],
  profit: ["gross_profit", "gross_margin_percent", "estimated_operating_result", "sales_without_cost"],
};

type AggregateReport = Record<string, Record<string, Metric>>;
export type ReportNarrator = {
  explain(input: { report: AggregateReport; locale: string; maxOutputTokens: number; signal: AbortSignal }):
    Promise<{ text: string; inputTokens: number; outputTokens: number }>;
};

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function projectReport(report: unknown): AggregateReport {
  const source = object(report);
  return Object.fromEntries(Object.entries(allowedMetrics).map(([module, fields]) => {
    const data = object(source[module]);
    return [module, Object.fromEntries(fields.map((key) => {
      const value = data[key];
      return [key, typeof value === "number" && Number.isFinite(value) ? value : null];
    }))];
  }));
}

export async function explainReport(report: unknown, locale: string, narrator?: ReportNarrator) {
  const data = projectReport(report);
  const fallback = { mode: "deterministic" as const, data };
  if (!narrator) return fallback;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const response = await Promise.race([
      narrator.explain({ report: data, locale: ["pt", "en", "fr", "kri"].includes(locale) ? locale : "pt",
        maxOutputTokens: 350, signal: controller.signal }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("Narrator timed out"));
        }, 5000);
      }),
    ]);
    if (!response.text.trim() || response.text.length > 3000
      || !Number.isSafeInteger(response.inputTokens) || response.inputTokens < 0
      || !Number.isSafeInteger(response.outputTokens) || response.outputTokens < 0 || response.outputTokens > 350) return fallback;
    return { mode: "provider" as const, data, ...response };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
