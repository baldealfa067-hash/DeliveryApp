import { RestaurantAiWhatsApp } from "@/components/RestaurantAiWhatsApp";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { formatCFA } from "@/lib/format";
import { useRestaurantBusinessDay } from "@/hooks/useRestaurantBusinessDay";

import { resolveQuestion, type QuestionIntent, type Topic } from "../../supabase/functions/_shared/itudoo-ai-conversation";

const modules = {
  sales: { recorded_sales: "money", order_count: "count" },
  expenses: { operational_expenses: "money", personal_expenses: "money" },
  stock: { tracked_products: "count", out_of_stock_products: "count", known_inventory_value: "money" },
  suppliers: { purchases_total: "money", payments_in_period: "money", current_outstanding: "money" },
  customer_debt: { payments_in_period: "money", current_outstanding: "money", current_overdue: "money" },
  employees: { employee_count: "count", paid_in_period: "money", pending_registered_payroll: "money" },
  cash: { cash_receipts: "money", orange_money_receipts: "money", closed_days: "count", cash_difference: "money" },
  profit: { gross_profit: "money", estimated_operating_result: "money", sales_without_cost: "count" },
} as const;
type Answer = { id: string; from: string; to: string; topic: Topic; data: Json; question?: string };
function record(value: Json | undefined) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
const dayMs = 86_400_000;

export function RestaurantAiReport({ businessId }: { businessId: string }) {
  const { t, i18n } = useTranslation();
  const day = useRestaurantBusinessDay();
  const [from, setFrom] = useState(day);
  const [to, setTo] = useState(day);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [question, setQuestion] = useState("");
  const [clarify, setClarify] = useState(false);
  const formatCount = new Intl.NumberFormat(i18n.language === "kri" ? "pt" : i18n.language);
  const cfaOrUnavailable = (value: Json | undefined) => typeof value === "number" ? formatCFA(value) : t("itudooAi.unavailable");
  const valid = !!from && !!to && from <= to && to <= day && Date.parse(to) - Date.parse(from) <= 30 * dayMs;
  const lookup = useMutation({
    mutationFn: async ({ topic, from, to, question }: QuestionIntent & { question?: string }) => {
      const args = { p_business_id: businessId, p_from: from, p_to: to };
      let result;
      switch (topic) {
        case "sales": result = await supabase.rpc("itudoo_ai_sales_summary", {
          p_business_id: businessId, p_start_at: `${from}T08:00:00Z`,
          p_end_at: new Date(Date.parse(`${to}T08:00:00Z`) + dayMs).toISOString(),
        }); break;
        case "expenses": result = await supabase.rpc("itudoo_ai_expenses_summary", {
          p_business_id: businessId, p_start_date: from, p_end_date: to,
        }); break;
        case "stock": result = await supabase.rpc("itudoo_ai_stock_summary", { p_business_id: businessId }); break;
        case "suppliers": result = await supabase.rpc("itudoo_ai_supplier_summary", args); break;
        case "customer_debt": result = await supabase.rpc("itudoo_ai_customer_debt_summary", args); break;
        case "employees": result = await supabase.rpc("itudoo_ai_employee_summary", args); break;
        case "cash": result = await supabase.rpc("itudoo_ai_cash_summary", args); break;
        case "profit": result = await supabase.rpc("itudoo_ai_profit_summary", args); break;
        case "all": result = await supabase.rpc("itudoo_ai_business_report", args); break;
      }
      if (result.error) throw result.error;
      return { id: crypto.randomUUID(), topic, from, to, question, data: result.data };
    },
    onSuccess: (answer) => setAnswers((previous) => [answer, ...previous].slice(0, 25)),
  });

  const submitQuestion = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!valid || lookup.isPending || !question.trim()) return;
    const intent = resolveQuestion(question, day, { topic: "all", from, to }, answers[0]);
    setClarify(!intent);
    if (!intent) return;
    lookup.mutate({ ...intent, question: question.trim() });
    setQuestion("");
  };

  const salesBreakdown = (answer: Answer) => {
    const rows = record(record(answer.data).sales_breakdown).daily;
    if (!Array.isArray(rows) || !rows.length) return null;
    const values = rows.map(record);
    const top = Math.max(1, ...values.map((row) => typeof row.revenue === "number" ? row.revenue : 0));
    return <section className="rounded-lg border bg-card p-3">
      <h3 className="font-semibold">{t("itudooAi.dailySales")}</h3>
      <ul className="mt-2 space-y-2 text-sm">
        {values.map((row) => typeof row.day === "string" && typeof row.revenue === "number" &&
          <li key={row.day} className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-2">
            <span>{row.day}</span>
            <div className="h-2 rounded-full bg-muted" aria-hidden="true">
              <div className="h-full rounded-full bg-primary" style={{ width: `${100 * Math.max(row.revenue, 0) / top}%` }} />
            </div>
            <span className="tabular-nums">{formatCFA(row.revenue)}</span>
          </li>)}
      </ul>
    </section>;
  };

  const display = (answer: Answer, topic: keyof typeof modules) => {
    const data = record(answer.topic === "all" ? record(answer.data)[topic] : answer.data);
    return <section key={topic} className="rounded-lg border bg-card p-3">
      <h3 className="font-semibold">{t(`itudooAi.${topic}`)}</h3>
      <dl className="mt-2 space-y-1 text-sm">
        {Object.entries(modules[topic]).map(([metric, kind]) => {
          const value = data[metric];
          return <div key={metric} className="flex justify-between gap-2">
            <dt>{t(`itudooAi.${metric}`)}</dt>
            <dd className="shrink-0 font-medium tabular-nums">{typeof value !== "number" ? t("itudooAi.unavailable")
              : kind === "money" ? formatCFA(value) : formatCount.format(value)}</dd>
          </div>;
        })}
      </dl>
      {topic === "cash" && <p className="mt-2 text-xs text-muted-foreground">{t("itudooAi.cashNote")}</p>}
      {topic === "stock" && <p className="mt-2 text-xs text-muted-foreground">{t("itudooAi.stockNote")}</p>}
    </section>;
  };

  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-2xl font-semibold">iTudoo AI</h2>
      <Button type="button" variant="outline" disabled={lookup.isPending || !answers.length}
        onClick={() => { setAnswers([]); setClarify(false); lookup.reset(); }}>{t("itudooAi.newConversation")}</Button>
    </div>
    <p className="text-sm text-muted-foreground">{t("itudooAi.readOnly")}</p>
    <RestaurantAiWhatsApp businessId={businessId} />
    <div className="flex flex-wrap gap-3">
      <label className="text-sm">{t("itudooAi.from")}<Input type="date" value={from} max={to || day} onChange={(event) => setFrom(event.target.value)} /></label>
      <label className="text-sm">{t("itudooAi.to")}<Input type="date" value={to} min={from} max={day} onChange={(event) => setTo(event.target.value)} /></label>
    </div>
    {!valid && <p role="alert" className="text-sm">{t("restaurantCompact.rangeError")}</p>}
    <div className="flex flex-wrap gap-2">
      {(["all", ...Object.keys(modules)] as Topic[]).map((topic) => <Button key={topic} type="button" variant="outline" size="sm"
        disabled={!valid || lookup.isPending} onClick={() => { setClarify(false); lookup.mutate({ topic, from, to }); }}>{t(`itudooAi.${topic}`)}</Button>)}
    </div>
    <form className="flex gap-2" onSubmit={submitQuestion}>
      <Input aria-label={t("itudooAi.question")} placeholder={t("itudooAi.question")} maxLength={300}
        value={question} onChange={(event) => setQuestion(event.target.value)} />
      <Button disabled={!valid || !question.trim() || lookup.isPending}>{t("itudooAi.ask")}</Button>
    </form>
    {clarify && <p role="status" className="text-sm">{t("itudooAi.clarify")}</p>}
    {lookup.isPending && <p role="status">{t("common.loading")}</p>}
    {lookup.isError && <p role="alert">{t("cashier.loadFailed")}</p>}
    <div aria-live="polite" className="space-y-4">
      {answers.map((answer) => <article key={answer.id} className="space-y-2">
        {answer.question && <p className="ml-auto max-w-fit rounded-lg bg-primary/10 px-3 py-2 text-sm">{answer.question}</p>}
        <h3 className="text-sm font-semibold">{t(`itudooAi.${answer.topic}`)}
          {answer.topic !== "stock" && ` · ${answer.from} — ${answer.to}`}</h3>
        {answer.topic === "all" && <div className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
          <p>{t("itudooAi.previousSales")} · {cfaOrUnavailable(record(record(answer.data).previous_sales).recorded_sales)}</p>
          {Number(record(record(answer.data).alerts).out_of_stock) > 0 && <p>{t("itudooAi.stockAlert")}</p>}
          {Number(record(record(answer.data).alerts).overdue_debts) > 0 && <p>{t("itudooAi.debtAlert")}</p>}
          {Number(record(record(answer.data).alerts).sales_without_cost) > 0 && <p>{t("itudooAi.costAlert")}</p>}
        </div>}
        {answer.topic === "all" && salesBreakdown(answer)}
        <div className="grid gap-2 md:grid-cols-2">
          {answer.topic === "all" ? (Object.keys(modules) as (keyof typeof modules)[]).map((topic) => display(answer, topic))
            : display(answer, answer.topic)}
        </div>
      </article>)}
    </div>
  </section>;
}
