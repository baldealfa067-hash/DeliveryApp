import { useState } from "react";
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
const select = "h-10 w-full rounded-md border bg-background px-2";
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
  const [lines, setLines] = useState<Editable[]>([]);
  const [method, setMethod] = useState("");
  const [filter, setFilter] = useState("");
  const [category, setCategory] = useState<Category>("kitchen");
  const [product, setProduct] = useState("");
  const [error, setError] = useState("");
  const listKey = ["restaurant-market-lists", businessId];
  const selectList = (row: List, next: "preview" | "edit" | "receive") => {
    setActive(row); setId(row.id); setMode(next);
    setDate(next === "receive" ? businessDay : row.planned_on);
    setSupplier(row.preferred_supplier_id ?? ""); setLines(fromSaved(row));
    setMethod(""); setProduct(""); setError("");
  };
  const reset = () => {
    setMode("new"); setActive(null); setId(null); setDate(today); setLines([]);
    setSupplier(""); setMethod(""); setProduct(""); setError("");
  };
  const save = useMutation({
    retry: false,
    mutationFn: async (key: string) => {
      const { error } = await supabase.rpc("save_restaurant_market_list", {
        p_id: key, p_business_id: businessId, p_planned_on: date, p_lines: values(lines, false),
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
    const doc: RestaurantPrintDocument = { business: { name: businessName }, meta: [
      t("marketList.plannedOn") + ": " + dateText(active.planned_on),
      ...(active.preferred_supplier_name ? [t("marketList.supplier") + ": " + active.preferred_supplier_name] : []),
      t("marketList.notReceipt"),
    ], rows: departments.flatMap((department) => {
      const group = rows.filter((row) => row.category === department);
      return group.length ? [{ label: t("restaurantOps." + department) },
        ...group.map((r) => ({ label: "[ ] " + r.name, value: r.quantity + " " + r.unit,
          detail: r.line_total === null ? undefined : formatCFA(r.line_total) }))] : [];
    }) };
    if (rows.some((r) => r.line_total !== null)) doc.total = { label: t("marketList.estimate"), value: formatCFA(rows.reduce((sum, r) => sum + (r.line_total ?? 0), 0)) };
    try {
      setError("");
      if (pdf) await downloadReceiptPdf(t("marketList.title"), doc, `feira-${active.planned_on}-${active.id.slice(0,8)}.pdf`);
      else printTicket(t("marketList.title"), doc);
    } catch {
      setError(t("marketList.printError"));
    }
  };
  const add = () => {
    const selected = visibleCatalog.find((p) => p.id === product);
    if (!selected || lines.length >= 100) return;
    setLines((old) => [...old, { product_id: selected.id, name: selected.name,
      unit: selected.purchase_by_weight ? "kg" : selected.unit, purchase_by_weight: selected.purchase_by_weight,
      category, quantity: "1", line_total: "", actualUnits: "" }]);
    setProduct("");
  };

  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-2xl font-semibold">{t("marketList.title")}</h2>
      {mode !== "new" && <Button type="button" variant="outline" disabled={pending} onClick={reset}>{t("marketList.new")}</Button>}
    </div>
    {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    {mode === "preview" && active ? <div className="space-y-3 rounded-xl border bg-card p-4">
      <h3 className="font-semibold">{dateText(active.planned_on)} · {t(active.validated_at ? "marketList.validated" : "marketList.planned")}</h3>
      {active.validated_at && active.bought_on && <p>{t("marketList.boughtOn")}: {dateText(active.bought_on)}</p>}
      {active.validated_at && <p className="text-sm text-muted-foreground">{t("marketList.originalPlan")}</p>}
      {active.preferred_supplier_name && <p>{t("marketList.supplier")}: {active.preferred_supplier_name}</p>}
      {departments.map((group) => {
        const rows = lines.filter((line) => line.category === group);
        return rows.length ? <div key={group}>
          <h4 className="font-medium">{t("restaurantOps." + group)}</h4>
          <ul>{rows.map((line) => <li key={line.product_id}>{line.name} · {line.quantity} {line.unit}
            {line.line_total !== "" && " · " + formatCFA(Number(line.line_total))}</li>)}</ul>
        </div> : null;
      })}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => void print(false)}>{t("marketList.print")}</Button>
        <Button type="button" variant="outline" onClick={() => void print(true)}>{t("marketList.pdf")}</Button>
        {!active.validated_at && <>
          <Button type="button" variant="outline" onClick={() => selectList(active, "edit")}>{t("marketList.edit")}</Button>
          <Button type="button" onClick={() => selectList(active, "receive")}>{t("marketList.receive")}</Button>
        </>}
      </div>
    </div> : <form className="space-y-4 rounded-xl border bg-card p-4" onSubmit={(e) => {
      e.preventDefault(); if (pending || !lines.length) return;
      setError("");
      if (receiving) { if (method && (method !== "unpaid" || supplier)) validate.mutate(); return; }
      const key = id ?? crypto.randomUUID(); setId(key); save.mutate(key);
    }}>
      <p className="text-sm text-muted-foreground">{t(receiving ? "marketList.receiveHelp" : "marketList.planHelp")}</p>
      <fieldset className="min-w-0 space-y-4" disabled={pending}>
        <div className="grid gap-3 sm:grid-cols-3">
          <label>{t(receiving ? "marketList.boughtOn" : "marketList.plannedOn")}
            <Input type="date" required max={receiving ? businessDay : undefined} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          {receiving && <label>{t("cashier.method")}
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
          <label>{t(method === "unpaid" ? "marketList.supplierRequired" : "marketList.supplierOptional")}
            <select className={select} required={receiving && method === "unpaid"} value={supplier} onChange={(e) => setSupplier(e.target.value)}>
              <option value="">{t("marketList.choose")}</option>
              {suppliers.data?.filter((s) => s.name !== anonymousSupplier).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </div>
        {(catalog.isError || suppliers.isError) && <p role="alert">{t("marketList.loadError")}</p>}
        {!receiving && <div className="grid items-end gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]">
          <label>{t("marketList.department")}<select className={select} value={category} onChange={(e) => { setCategory(e.target.value as Category); setProduct(""); }}>
            {departments.map((lane) => <option key={lane} value={lane}>{t("restaurantOps." + lane)}</option>)}
          </select></label>
          <label>{t("manualOrder.searchProducts")}<Input type="search" value={filter} onChange={(e) => { setFilter(e.target.value); setProduct(""); }} /></label>
          <label>{t("restaurantOps.selectProduct")}<select className={select} value={product} onChange={(e) => setProduct(e.target.value)}>
            <option value="">{t("marketList.choose")}</option>
            {visibleCatalog.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.purchase_by_weight ? "kg" : p.unit}</option>)}
          </select></label>
          <Button type="button" variant="outline" onClick={add} disabled={!product || lines.length >= 100}>{t("marketList.add")}</Button>
        </div>}
        {lines.map((line, index) => {
          const update = (key: "quantity" | "line_total" | "actualUnits", value: string) =>
            setLines((current) => current.map((row, i) => i === index ? { ...row, [key]: value } : row));
          return <div key={line.product_id + ":" + line.category} className="grid items-end gap-2 border-t pt-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="font-medium">{line.name} <span className="text-sm text-muted-foreground">· {t("restaurantOps." + line.category)}</span></div>
            <label>{t("restaurantOps.quantity")} ({line.unit})
              <Input type="number" required min=".001" max="999999" step=".001" value={line.quantity} onChange={(e) => update("quantity", e.target.value)} />
            </label>
            {receiving && line.purchase_by_weight && <label>{t("restaurantStock.receivedUnits")}
              <Input type="number" required min="1" max="999999" step="1" value={line.actualUnits} onChange={(e) => update("actualUnits", e.target.value)} />
            </label>}
            <label>{t(receiving ? "marketList.actualLineValue" : "marketList.estimateLine")}
              <Input type="number" required={receiving} min="0" max="99999999" step="1" value={line.line_total} onChange={(e) => update("line_total", e.target.value)} />
            </label>
            <Button type="button" variant="outline" onClick={() => setLines((current) => current.filter((_, i) => i !== index))}>
              {t(receiving ? "marketList.notReceived" : "common.delete")}
            </Button>
          </div>;
        })}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>{t(receiving ? "marketList.actualTotal" : "marketList.estimate")}: {formatCFA(lines.reduce((sum, line) => sum + Number(line.line_total), 0))}</strong>
          <div className="flex gap-2">
            {active && <Button type="button" variant="outline" onClick={() => selectList(active, "preview")}>{t("common.cancel")}</Button>}
            <Button type="submit" disabled={!lines.length || pending || (receiving && (!method || (method === "unpaid" && !supplier)))}>
              {t(receiving ? "marketList.validate" : "marketList.save")}
            </Button>
          </div>
        </div>
      </fieldset>
    </form>}
    <div className="space-y-2">
      <h3 className="font-semibold">{t("marketList.history")}</h3>
      {lists.isPending ? <p>{t("common.loading")}</p> : lists.isError ? <p role="alert">{t("marketList.loadError")}</p>
        : (lists.data ?? []).length === 0 ? <p>{t("marketList.empty")}</p>
        : lists.data?.map((row) => <Button className="w-full justify-start" type="button" variant="outline" key={row.id}
          disabled={pending} aria-pressed={active?.id === row.id} onClick={() => selectList(row, "preview")}>
          {dateText(row.planned_on)} · {t(row.validated_at ? "marketList.validated" : "marketList.planned")} · {row.id.slice(0,8)}
        </Button>)}
    </div>
  </section>;
}
