export type Draft = {
  kind: "purchase" | "expense" | "sales_report" | "unknown";
  date: string | null;
  supplier: string | null;
  description: string | null;
  amount: number | null;
  payment: "cash" | "orange_money" | "unpaid" | null;
  lines: { name: string; quantity: number | null; unit: string | null; total: number | null }[];
};

const maybe = <T>(shape: T) => ({ anyOf: [shape, { type: "null" }] });
export const draftSchema = {
  type: "object", additionalProperties: false,
  required: ["kind", "date", "supplier", "description", "amount", "payment", "lines"],
  properties: {
    kind: { type: "string", enum: ["purchase", "expense", "sales_report", "unknown"] },
    date: maybe({ type: "string" }), supplier: maybe({ type: "string" }),
    description: maybe({ type: "string" }), amount: maybe({ type: "number" }),
    payment: maybe({ type: "string", enum: ["cash", "orange_money", "unpaid"] }),
    lines: { type: "array", items: {
      type: "object", additionalProperties: false,
      required: ["name", "quantity", "unit", "total"],
      properties: { name: { type: "string" }, quantity: maybe({ type: "number" }),
        unit: maybe({ type: "string" }), total: maybe({ type: "number" }) },
    } },
  },
};

const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
const money = (n: unknown): n is number => positive(n) && Number.isSafeInteger(n) && n <= 1_000_000_000;
export const compact = (s: unknown) => typeof s === "string" && s.trim().length > 0 && s.trim().length <= 250;
const dateOk = (s: string | null, today: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s && s <= today;
export function missingFields(draft: Draft, today: string): string[] {
  if (draft.kind === "sales_report") return [];
  if (draft.kind === "unknown") return ["tipo de registo"];
  const missing: string[] = [];
  if (!dateOk(draft.date, today)) missing.push("data");
  if (!money(draft.amount)) missing.push("total em FCFA");
  if (draft.payment !== "cash" && draft.payment !== "orange_money" && (draft.kind !== "purchase" || draft.payment !== "unpaid")) missing.push("forma de pagamento");
  if (draft.kind === "expense" && !compact(draft.description)) missing.push("descrição");
  if (draft.kind === "purchase") {
    if (!compact(draft.supplier)) missing.push("fornecedor");
    if (!draft.lines.length || draft.lines.length > 30 ||
        draft.lines.some(line => !compact(line.name) || !positive(line.quantity) || !compact(line.unit) || !money(line.total))) {
      missing.push("produtos, quantidades, unidades e subtotais");
    } else if (draft.lines.reduce((sum, line) => sum + Number(line.total), 0) !== draft.amount) {
      missing.push("confirmar a diferença entre os subtotais e o total");
    }
  }
  return missing;
}
