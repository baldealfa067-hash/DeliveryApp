import { ArrowUp, RotateCcw, SlidersHorizontal, Sparkles } from "lucide-react";
import { RestaurantAiWhatsApp } from "@/components/RestaurantAiWhatsApp";
import { useEffect, useRef, useState } from "react";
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
type Answer = { id: string; from: string; to: string; topic: Topic; data: Json; question?: string; explanation?: string };
function record(value: Json | undefined) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
const dayMs = 86_400_000;

export function RestaurantAiReport({ businessId, embedded = false }: { businessId: string; embedded?: boolean }) {
  const { t, i18n } = useTranslation();
  const day = useRestaurantBusinessDay();
  const [from, setFrom] = useState(day);
  const [to, setTo] = useState(day);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [question, setQuestion] = useState("");
  const [clarify, setClarify] = useState(false);
  const [reportTopic, setReportTopic] = useState<Topic>("all");
  const conversation = useRef<HTMLDivElement>(null);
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
    onSuccess: (answer) => {
      setAnswers((previous) => [answer, ...previous].slice(0, 25));
      if (answer.question) explain.mutate(answer);
    },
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

  const explain = useMutation({
    mutationFn: async (answer: Answer) => {
      const { topic, from, to } = answer;
      const { data, error } = await supabase.functions.invoke<{ text?: string }>("itudoo-ai-explain", {
        body: { businessId, topic, from, to, locale: i18n.resolvedLanguage ?? i18n.language },
      });
      if (error) throw error;
      return { id: answer.id, text: data?.text };
    },
    onSuccess: ({ id, text }) => {
      if (text) setAnswers((previous) => previous.map((answer) => answer.id === id ? { ...answer, explanation: text } : answer));
    },
  });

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

  useEffect(() => {
    const thread = conversation.current;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [answers, lookup.isPending, lookup.isError, clarify]);

  const suggestions = [
    { topic: "sales", key: "suggestSales" },
    { topic: "stock", key: "suggestStock" },
    { topic: "customer_debt", key: "suggestDebts" },
  ] as const;

  return <section className="mx-auto max-w-5xl space-y-3">
    <header className="flex flex-wrap items-center justify-between gap-3 px-1 pb-2">
      {!embedded && <h2 className="flex items-center gap-2 text-2xl font-semibold">
        <Sparkles className="h-5 w-5 text-primary" aria-hidden="true" />iTudoo AI
      </h2>}
      <div className="flex flex-wrap items-center gap-2">
        <RestaurantAiWhatsApp businessId={businessId} />
        {!!answers.length && <Button type="button" variant="ghost" className="gap-2" disabled={lookup.isPending}
          onClick={() => { setAnswers([]); setQuestion(""); setClarify(false); lookup.reset(); }}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" />{t("itudooAi.newConversation")}
        </Button>}
      </div>
    </header>
    <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div ref={conversation} className="max-h-[55dvh] min-h-72 space-y-5 overflow-y-auto px-4 py-6 sm:min-h-96 sm:px-8"
        aria-live="polite">
        {!answers.length && <div className="mx-auto flex min-h-56 max-w-lg flex-col items-center justify-center gap-4 text-center sm:min-h-72">
          <div className="rounded-2xl bg-primary/10 p-3 text-primary"><Sparkles className="h-6 w-6" aria-hidden="true" /></div>
          <h3 className="text-xl font-semibold sm:text-2xl">{t("itudooAi.greeting")}</h3>
          <div className="flex flex-wrap justify-center gap-2">
            {suggestions.map(({ topic, key }) => <Button key={topic} type="button" variant="outline" size="sm"
              className="h-auto min-h-9 whitespace-normal" disabled={lookup.isPending} onClick={() => {
                setClarify(false);
                lookup.mutate({ topic, from: day, to: day, question: t(`itudooAi.${key}`) });
              }}>{t(`itudooAi.${key}`)}</Button>)}
          </div>
        </div>}
      {[...answers].reverse().map((answer) => <article key={answer.id} className="space-y-2">
        {answer.question && <p className="ml-auto w-fit max-w-[85%] break-words rounded-2xl rounded-br-sm bg-primary/10 px-4 py-2 text-sm">{answer.question}</p>}
        <h3 className="text-sm font-semibold">{t(`itudooAi.${answer.topic}`)}
          {answer.topic !== "stock" && ` · ${answer.from} — ${answer.to}`}</h3>
        {answer.topic === "all" && <div className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
          <p>{t("itudooAi.previousSales")} · {cfaOrUnavailable(record(record(answer.data).previous_sales).recorded_sales)}</p>
          {Number(record(record(answer.data).alerts).out_of_stock) > 0 && <p>{t("itudooAi.stockAlert")}</p>}
          {Number(record(record(answer.data).alerts).overdue_debts) > 0 && <p>{t("itudooAi.debtAlert")}</p>}
          {Number(record(record(answer.data).alerts).sales_without_cost) > 0 && <p>{t("itudooAi.costAlert")}</p>}
        </div>}
        {answer.topic === "all" && salesBreakdown(answer)}
        {answer.explanation && <p className="whitespace-pre-line rounded-lg border bg-muted/40 p-3 text-sm">{answer.explanation}</p>}
        <div className={answer.topic === "all" ? "grid gap-2 md:grid-cols-2" : "max-w-xl"}>
          {answer.topic === "all" ? (Object.keys(modules) as (keyof typeof modules)[]).map((topic) => display(answer, topic))
            : display(answer, answer.topic)}
        </div>
      </article>)}
        {clarify && <p role="status" className="text-sm">{t("itudooAi.clarify")}</p>}
        {lookup.isPending && <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>}
        {lookup.isError && <p role="alert" className="text-sm text-destructive">{t("cashier.loadFailed")}</p>}
      </div>
      <form className="flex items-center gap-2 border-t bg-muted/25 p-3 sm:p-4" onSubmit={submitQuestion}>
        <Input className="h-11 min-w-0 rounded-xl bg-background" aria-label={t("itudooAi.question")}
          placeholder={t("itudooAi.question")} maxLength={300} value={question} onChange={(event) => setQuestion(event.target.value)} />
        <Button type="submit" size="icon" className="h-11 w-11 shrink-0 rounded-xl" aria-label={t("itudooAi.ask")}
          disabled={!valid || !question.trim() || lookup.isPending}><ArrowUp className="h-5 w-5" aria-hidden="true" /></Button>
      </form>
    </div>
    <details className="rounded-xl border bg-card px-4 py-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium">
        <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />{t("itudooAi.reportsAndDates")}
        <span aria-hidden="true" className="ml-auto text-muted-foreground">⌄</span>
      </summary>
      <form className="mt-3 grid items-end gap-2 sm:grid-cols-[1fr_1fr_1.5fr_auto]" onSubmit={(event) => {
        event.preventDefault();
        if (valid && !lookup.isPending) { setClarify(false); lookup.mutate({ topic: reportTopic, from, to }); }
      }}>
        <label className="min-w-0 text-sm">{t("itudooAi.from")}<Input type="date" value={from} max={to || day} onChange={(event) => setFrom(event.target.value)} /></label>
        <label className="min-w-0 text-sm">{t("itudooAi.to")}<Input type="date" value={to} min={from} max={day} onChange={(event) => setTo(event.target.value)} /></label>
        <label className="min-w-0 text-sm">{t("itudooAi.reportType")}
          <select className="block h-10 w-full rounded-md border bg-background px-2" value={reportTopic} onChange={(event) => setReportTopic(event.target.value as Topic)}>
            {(["all", ...Object.keys(modules)] as Topic[]).map((topic) => <option key={topic} value={topic}>{t(`itudooAi.${topic}`)}</option>)}
          </select>
        </label>
        <Button type="submit" variant="outline" disabled={!valid || lookup.isPending}>{t("itudooAi.viewReport")}</Button>
      </form>
      {!valid && <p role="alert" className="mt-2 text-sm">{t("restaurantCompact.rangeError")}</p>}
    </details>
  </section>;
}
