import { useId, useState, type ReactNode } from "react";
import { CalendarDays, CheckCircle2, ChefHat, ClipboardList, FileDown, History, Plus, Printer, Search, ShoppingBasket, Wine } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCatalog, useSuppliers } from "@/components/RestaurantOperations";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { todayInBissau, useRestaurantBusinessDay } from "@/hooks/useRestaurantBusinessDay";
import { formatCFA } from "@/lib/format";
import { searchKey } from "@/lib/searchKey";
import { downloadReceiptPdf, printTicket, type RestaurantPrintDocument } from "@/lib/restaurantPrint";

type List = Database["public"]["Tables"]["restaurant_market_lists"]["Row"];
type Category = "kitchen" | "bar";
type Line = { product_id: string; name: string; unit: string; purchase_by_weight: boolean; category: Category; quantity: number; line_total: number | null };
type Editable = Omit<Line, "quantity" | "line_total"> & { quantity: string; line_total: string; actualUnits: string };
const departments = ["kitchen", "bar"] as const;
const select = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm";
const labelClass = "block min-w-0 space-y-1.5 text-sm font-medium";
const panelClass = "min-w-0 overflow-hidden rounded-2xl border bg-card";
function Step({ number, title, children }: { number: string; title: string; children: ReactNode }) {
  return <section className={panelClass}>
    <div className="flex items-center gap-3 border-b bg-muted/25 px-4 py-3.5 sm:px-5">
      <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-xs font-bold text-primary">{number}</span>
      <h3 className="text-sm font-semibold sm:text-base">{title}</h3>
    </div>
    <div className="min-w-0 p-4 sm:p-5">{children}</div>
  </section>;
}
const anonymousSupplier = "Feira (pago na hora)";
const dateText = (date: string) => date.split("-").reverse().join("/");
const fromSaved = (list: List): Editable[] => (list.lines as unknown as Line[]).map((line) => ({
  ...line, quantity: String(line.quantity), line_total: line.line_total === null ? "" : String(line.line_total), actualUnits: "",
}));
const values = (lines: Editable[], actual: boolean) => lines.map((line) => ({
  product_id: line.product_id, category: line.category,
  quantity: Number(actual && line.purchase_by_weight ? line.actualUnits : line.quantity),
  line_total: line.line_total === "" ? null : Number(line.line_total),
  ...(actual && line.purchase_by_weight ? { purchase_weight_kg: Number(line.quantity) } : {}),
}));

export function RestaurantMarketLists({ businessId, businessName }: { businessId: string; businessName: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const catalog = useCatalog(businessId);
  const suppliers = useSuppliers(businessId);
  const today = todayInBissau();
  const businessDay = useRestaurantBusinessDay();
  const lists = useQuery({
    queryKey: ["restaurant-market-lists", businessId],
    queryFn: async () => {
      const { data, error } = await supabase.from("restaurant_market_lists").select("*").eq("business_id", businessId)
        .order("created_at", { ascending: false }).order("id", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const [active, setActive] = useState<List | null>(null);
  const [mode, setMode] = useState<"new" | "edit" | "preview" | "receive">("new");
  const [id, setId] = useState<string | null>(null);
  const [date, setDate] = useState(today);
  const [supplier, setSupplier] = useState("");
  const [cash, setCash] = useState("");
  const cashHintId = useId();
  const [lines, setLines] = useState<Editable[]>([]);
  const [method, setMethod] = useState("");
  const [filter, setFilter] = useState("");
  const [category, setCategory] = useState<Category>("kitchen");
  const [error, setError] = useState("");
  const listKey = ["restaurant-market-lists", businessId];
  const selectList = (row: List, next: "preview" | "edit" | "receive") => {
    setActive(row); setId(row.id); setMode(next);
    setDate(next === "receive" ? businessDay : row.planned_on);
    setSupplier(row.preferred_supplier_id ?? ""); setCash(row.cash_handed == null ? "" : String(row.cash_handed)); setLines(fromSaved(row));
    setMethod(""); setFilter(""); setError("");
  };
  const reset = () => {
    setMode("new"); setActive(null); setId(null); setDate(today); setLines([]);
    setSupplier(""); setCash(""); setMethod(""); setFilter(""); setError("");
  };
  const save = useMutation({
    retry: false,
    mutationFn: async (key: string) => {
      const { error } = await supabase.rpc("save_restaurant_market_list_cash", {
        p_id: key, p_business_id: businessId, p_planned_on: date, p_lines: values(lines, false),
        ...(cash !== "" ? { p_cash_handed: Number(cash) } : {}),
        ...(supplier ? { p_supplier_id: supplier } : {}),
      });
      if (error) throw error;
      const result = await supabase.from("restaurant_market_lists").select("*").eq("business_id", businessId).eq("id", key).single();
      if (result.error) throw result.error;
      return result.data;
    },
    onSuccess: async (row) => {
      selectList(row, "preview"); await qc.invalidateQueries({ queryKey: listKey });
    },
    onError: (e) => setError(e.message),
  });
  const validate = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!active) throw new Error(t("marketList.choose"));
      const { error } = await supabase.rpc("validate_restaurant_market_list", {
        p_id: active.id, p_business_id: businessId, p_bought_on: date, p_lines: values(lines, true),
        ...(supplier ? { p_supplier_id: supplier } : {}),
        ...(method === "unpaid" ? {} : { p_method: method }),
      });
      if (error) throw error;
      return { ...active, bought_on: date, purchase_id: active.id, validated_at: new Date().toISOString() };
    },
    onSuccess: async (row) => {
      selectList(row, "preview");
      await Promise.all(["restaurant-market-lists", "restaurant-purchases", "restaurant-products", "restaurant-inventory",
        "restaurant-suppliers", "restaurant-supplier-payments", "menu-para-manual", "business",
        "restaurant-monthly-spending", "restaurant-recipe", "restaurant-operations-finance", "restaurant-station-finance"
      ].map((key) => qc.invalidateQueries({ queryKey: [key, businessId] })));
    },
    onError: (e) => setError(e.message),
  });
  const pending = save.isPending || validate.isPending;
  const receiving = mode === "receive";
  const visibleCatalog = (catalog.data ?? []).filter((p) => searchKey(p.name).includes(searchKey(filter))
    && !lines.some((l) => l.product_id === p.id && l.category === category));
  const print = async (pdf: boolean) => {
    if (!active) return;
    const rows = active.lines as unknown as Line[];
    const estimate = rows.reduce((sum, row) => sum + (row.line_total ?? 0), 0);
    const projected = active.cash_handed == null ? null : active.cash_handed - estimate;
    const showBalance = projected !== null && (projected < 0 || rows.every((row) => row.line_total !== null));
    const doc: RestaurantPrintDocument = { business: { name: businessName }, meta: [
      t("marketList.plannedOn") + ": " + dateText(active.planned_on),
      ...(active.preferred_supplier_name ? [t("marketList.supplier") + ": " + active.preferred_supplier_name] : []),
      ...(active.cash_handed == null ? [] : [t("marketList.cashHanded") + ": " + formatCFA(active.cash_handed)]),
      ...(showBalance && projected !== null ? [
        t(projected < 0 ? "marketList.cashOver" : "marketList.cashBalance") + ": " + formatCFA(Math.abs(projected)),
      ] : []),
      t("marketList.notReceipt"),
    ], rows: departments.flatMap((department) => {
      const group = rows.filter((row) => row.category === department);
      return group.length ? [{ label: t("restaurantOps." + department) },
        ...group.map((r) => ({ label: "[ ] " + r.name, value: r.quantity + " " + r.unit,
          detail: r.line_total === null ? undefined : formatCFA(r.line_total) }))] : [];
    }) };
    if (rows.some((r) => r.line_total !== null)) doc.total = { label: t("marketList.estimate"), value: formatCFA(estimate) };
    try {
      setError("");
      if (pdf) await downloadReceiptPdf(t("marketList.title"), doc, `feira-${active.planned_on}-${active.id.slice(0,8)}.pdf`);
      else printTicket(t("marketList.title"), doc);
    } catch {
      setError(t("marketList.printError"));
    }
  };
  const add = (id: string) => {
    const selected = visibleCatalog.find((p) => p.id === id);
    if (!selected) return;
    setLines((old) => old.length >= 100 || old.some((line) => line.product_id === id && line.category === category) ? old :
      [...old, { product_id: selected.id, name: selected.name,
        unit: selected.purchase_by_weight ? "kg" : selected.unit, purchase_by_weight: selected.purchase_by_weight,
        category, quantity: "1", line_total: "", actualUnits: "" }]);
  };
  const total = lines.reduce((sum, line) => sum + Number(line.line_total), 0);
  const history = lists.data ?? [];
  const budget = cash === "" ? null : Number(cash);
  const cashBalance = (amount: number, subtotal: number, allPriced: boolean) => {
    const delta = amount - subtotal;
    return <div className="space-y-1.5 rounded-xl border bg-muted/20 p-3 text-sm">
      <div className="flex flex-wrap justify-between gap-1.5">
        <span className="text-muted-foreground">{t("marketList.cashHanded")}</span>
        <strong className="tabular-nums">{formatCFA(amount)}</strong>
      </div>
      {(allPriced || delta < 0) && <div className={`flex flex-wrap justify-between gap-1.5 ${delta < 0 ? "font-medium text-destructive" : "text-muted-foreground"}`}>
        <span>{t(delta < 0 ? "marketList.cashOver" : "marketList.cashBalance")}</span>
        <strong className="tabular-nums">{formatCFA(Math.abs(delta))}</strong>
      </div>}
    </div>;
  };

  return <section className="mx-auto w-full min-w-0 max-w-6xl space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4 sm:p-5">
      <div className="flex min-w-0 items-center gap-3">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><ShoppingBasket className="h-5 w-5" aria-hidden /></div>
        <div className="min-w-0">
          <h2 className="text-xl font-bold tracking-tight sm:text-2xl">{t("marketList.title")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("marketList.subtitle")}</p>
        </div>
      </div>
      {mode !== "new" && <Button type="button" variant="outline" disabled={pending} onClick={reset}><Plus className="mr-1.5 h-4 w-4" aria-hidden />{t("marketList.new")}</Button>}
    </header>
    {error && <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{error}</p>}
    {mode === "preview" && active ? <div className="min-w-0 space-y-5 rounded-2xl border bg-card p-4 sm:p-5">
      <h3 className="font-semibold">{dateText(active.planned_on)} · {t(active.validated_at ? "marketList.validated" : "marketList.planned")}</h3>
      {active.validated_at && active.bought_on && <p>{t("marketList.boughtOn")}: {dateText(active.bought_on)}</p>}
      {active.validated_at && <p className="text-sm text-muted-foreground">{t("marketList.originalPlan")}</p>}
      {active.cash_handed != null && cashBalance(active.cash_handed, total, lines.every((line) => line.line_total !== ""))}
      {active.preferred_supplier_name && <p>{t("marketList.supplier")}: {active.preferred_supplier_name}</p>}
      {departments.map((group) => {
        const rows = lines.filter((line) => line.category === group);
        return rows.length ? <div key={group} className="space-y-2 rounded-xl border bg-muted/20 p-3">
          <h4 className="font-medium">{t("restaurantOps." + group)}</h4>
          <ul className="divide-y">{rows.map((line) => <li className="break-words py-2 text-sm" key={line.product_id}>{line.name} · {line.quantity} {line.unit}
            {line.line_total !== "" && " · " + formatCFA(Number(line.line_total))}</li>)}</ul>
        </div> : null;
      })}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => void print(false)}><Printer className="mr-1.5 h-4 w-4" aria-hidden />{t("marketList.print")}</Button>
        <Button type="button" variant="outline" onClick={() => void print(true)}><FileDown className="mr-1.5 h-4 w-4" aria-hidden />{t("marketList.pdf")}</Button>
        {!active.validated_at && <>
          <Button type="button" variant="outline" onClick={() => selectList(active, "edit")}>{t("marketList.edit")}</Button>
          <Button type="button" onClick={() => selectList(active, "receive")}>{t("marketList.receive")}</Button>
        </>}
      </div>
    </div> : <form className="min-w-0" onSubmit={(e) => {
      e.preventDefault(); if (pending || !lines.length) return;
      setError("");
      if (receiving) { if (method && (method !== "unpaid" || supplier)) validate.mutate(); return; }
      const key = id ?? crypto.randomUUID(); setId(key); save.mutate(key);
    }}>
      <fieldset className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_17rem]" disabled={pending}>
        <div className="min-w-0 space-y-4">
          <Step number="01" title={t(receiving ? "marketList.receiptDetails" : "marketList.planDetails")}>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <label className={labelClass}>{t(receiving ? "marketList.boughtOn" : "marketList.plannedOn")}
                <Input className="min-w-0" type="date" required max={receiving ? businessDay : undefined} value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
              {receiving && <label className={labelClass}>{t("cashier.method")}
                <select className={select} required value={method} onChange={(e) => {
                  setMethod(e.target.value);
                  if (suppliers.data?.find((s) => s.id === supplier)?.name === anonymousSupplier) setSupplier("");
                }}>
                  <option value="">{t("marketList.choose")}</option>
                  <option value="cash">{t("marketList.paidCash")}</option>
                  <option value="orange_money">{t("marketList.paidOrange")}</option>
                  <option value="unpaid">{t("marketList.unpaid")}</option>
                </select>
              </label>}
              <label className={labelClass}>{t(method === "unpaid" ? "marketList.supplierRequired" : "marketList.supplierOptional")}
                <select className={select} required={receiving && method === "unpaid"} value={supplier} onChange={(e) => setSupplier(e.target.value)}>
                  <option value="">{t("marketList.choose")}</option>
                  {suppliers.data?.filter((s) => s.name !== anonymousSupplier).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              {!receiving && <div className="min-w-0">
                <label className={labelClass}>{t("marketList.cashInput")}
                  <Input type="number" inputMode="numeric" min="0" max="999999999" step="1" placeholder="60000"
                    aria-describedby={cashHintId} value={cash} onChange={(e) => setCash(e.target.value)} />
                </label>
                <p id={cashHintId} className="mt-1 text-xs text-muted-foreground">{t("marketList.cashHint")}</p>
              </div>}
            </div>
            {(catalog.isError || suppliers.isError) && <p className="mt-2 text-sm text-destructive" role="alert">{t("marketList.loadError")}</p>}
          </Step>
          {!receiving && <Step number="02" title={t("marketList.addProducts")}>
            <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label={t("marketList.department")}>
              {departments.map((lane) => {
                const Icon = lane === "kitchen" ? ChefHat : Wine;
                const on = category === lane;
                return <Button key={lane} type="button" size="sm" aria-pressed={on} variant={on ? "default" : "outline"}
                  onClick={() => { setCategory(lane); setFilter(""); }}>
                  <Icon className="mr-1.5 h-4 w-4" aria-hidden />{t("restaurantOps." + lane)}
                </Button>;
              })}
            </div>
            <label className={labelClass}>{t("manualOrder.searchProducts")}
              <span className="relative block">
                <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden />
                <Input className="pl-9" type="search" placeholder={t("marketList.searchHint")} value={filter} onChange={(e) => setFilter(e.target.value)} />
              </span>
            </label>
            <div className="mt-3 max-h-52 overflow-y-auto rounded-xl border">
              {catalog.isPending ? <p className="p-3 text-sm text-muted-foreground">{t("common.loading")}</p>
                : !visibleCatalog.length ? <p className="p-3 text-sm text-muted-foreground">{t("marketList.noProducts")}</p>
                : <ul className="divide-y">
                  {visibleCatalog.map((p) => <li className="flex min-w-0 items-center justify-between gap-2 px-3 py-2" key={p.id}>
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium">{p.name}</p>
                      <p className="text-xs text-muted-foreground">{p.purchase_by_weight ? "kg" : p.unit}</p>
                    </div>
                    <Button type="button" size="sm" variant="outline" aria-label={t("marketList.addNamed", { name: p.name })}
                      disabled={lines.length >= 100} onClick={() => add(p.id)}>
                      <Plus className="mr-1 h-3.5 w-3.5" aria-hidden />{t("marketList.addShort")}
                    </Button>
                  </li>)}
                </ul>}
            </div>
          </Step>}
          <Step number={receiving ? "02" : "03"} title={t(receiving ? "marketList.receivedProducts" : "marketList.selectedProducts")}>
            {!lines.length ? <div className="flex items-center gap-3 rounded-xl border border-dashed bg-muted/20 p-4">
              <ClipboardList className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
              <p className="text-sm text-muted-foreground">{t("marketList.emptyItems")}</p>
            </div> : <div className="space-y-4">
              {departments.map((lane) => {
                const grouped = lines.filter((line) => line.category === lane);
                if (!grouped.length) return null;
                const Icon = lane === "kitchen" ? ChefHat : Wine;
                return <div className="overflow-hidden rounded-xl border" key={lane}>
                  <h4 className="flex items-center gap-2 border-b bg-muted/35 px-3 py-2.5 text-sm font-semibold">
                    <Icon className="h-4 w-4 text-primary" aria-hidden />{t("restaurantOps." + lane)}
                    <span className="ml-auto rounded-full bg-background px-2 py-0.5 text-xs">{grouped.length}</span>
                  </h4>
                  <div className="divide-y">
                    {grouped.map((line) => {
                      const update = (key: "quantity" | "line_total" | "actualUnits", value: string) =>
                        setLines((current) => current.map((row) => row === line ? { ...row, [key]: value } : row));
                      return <div key={line.product_id} className="min-w-0 space-y-2 px-3 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="min-w-0 break-words text-sm font-semibold">{line.name}</p>
                          <Button type="button" variant="ghost" size="sm" onClick={() => setLines((current) =>
                            current.filter((row) => row !== line))}>{t(receiving ? "marketList.notReceived" : "common.delete")}</Button>
                        </div>
                        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                          <label className={labelClass}>{t("restaurantOps.quantity")} ({line.unit})
                            <Input type="number" required min=".001" max="999999" step=".001" value={line.quantity} onChange={(e) => update("quantity", e.target.value)} />
                          </label>
                          {receiving && line.purchase_by_weight && <label className={labelClass}>{t("restaurantStock.receivedUnits")}
                            <Input type="number" required min="1" max="999999" step="1" value={line.actualUnits} onChange={(e) => update("actualUnits", e.target.value)} />
                          </label>}
                          <label className={labelClass}>{t(receiving ? "marketList.actualLineValue" : "marketList.estimateLine")}
                            <Input type="number" required={receiving} min="0" max="99999999" step="1" value={line.line_total} onChange={(e) => update("line_total", e.target.value)} />
                          </label>
                        </div>
                      </div>;
                    })}
                  </div>
                </div>;
              })}
            </div>}
          </Step>
        </div>
        <aside className="min-w-0 overflow-hidden rounded-2xl border bg-card xl:sticky xl:top-4" aria-label={t("marketList.summary")}>
          <div className="border-b bg-primary/5 px-4 py-3.5">
            <div className="flex items-center gap-2 text-sm font-semibold"><ClipboardList className="h-4 w-4 text-primary" aria-hidden />{t("marketList.summary")}</div>
            <p className="mt-1 break-words text-xs text-muted-foreground">{businessName}</p>
          </div>
          <div className="space-y-4 p-4">
            <div className="space-y-2 text-sm">
              {departments.map((lane) => <div className="flex items-center justify-between gap-2" key={lane}>
                <span className="text-muted-foreground">{t("restaurantOps." + lane)}</span><span className="tabular-nums">{lines.filter((row) => row.category === lane).length}</span>
              </div>)}
            </div>
            <div className="border-t pt-3">
              <p className="text-xs font-medium text-muted-foreground">{t(receiving ? "marketList.actualTotal" : "marketList.estimate")}</p>
              <p className="mt-1 break-words text-2xl font-bold tracking-tight tabular-nums">{formatCFA(total)}</p>
            </div>
            {!receiving && budget !== null && cashBalance(budget, total, lines.length > 0 && lines.every((line) => line.line_total !== ""))}
            <Button className="w-full" type="submit" disabled={!lines.length || pending || (receiving && (!method || (method === "unpaid" && !supplier)))}>
              {t(pending ? "common.loading" : receiving ? "marketList.validate" : "marketList.save")}
            </Button>
            {active && <Button className="w-full" type="button" variant="outline" onClick={() => selectList(active, "preview")}>{t("common.cancel")}</Button>}
            <p className="text-xs leading-relaxed text-muted-foreground">{t(receiving ? "marketList.receiveHelp" : "marketList.planHelp")}</p>
          </div>
        </aside>
      </fieldset>
    </form>}
    <section className={panelClass}>
      <div className="flex items-center gap-2 border-b bg-muted/25 px-4 py-3.5 sm:px-5">
        <History className="h-4 w-4 text-primary" aria-hidden />
        <h3 className="text-sm font-semibold sm:text-base">{t("marketList.history")}</h3>
      </div>
      {lists.isPending ? <p className="p-4 text-sm text-muted-foreground">{t("common.loading")}</p>
        : lists.isError ? <p className="p-4 text-sm text-destructive" role="alert">{t("marketList.loadError")}</p>
        : !history.length ? <p className="p-4 text-sm text-muted-foreground sm:px-5">{t("marketList.empty")}</p>
        : <ul className="divide-y">{history.map((row) => <li key={row.id}>
          <button className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5"
            type="button" disabled={pending} aria-pressed={active?.id === row.id} onClick={() => selectList(row, "preview")}>
            {row.validated_at ? <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden /> : <CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
            <span className="min-w-0 flex flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <strong>{dateText(row.planned_on)}</strong><span className="break-words text-muted-foreground">{row.preferred_supplier_name || row.id.slice(0,8)}</span>
            </span>
            <span className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs font-medium">{t(row.validated_at ? "marketList.validated" : "marketList.planned")}</span>
          </button>
        </li>)}</ul>}
    </section>
  </section>;
}
