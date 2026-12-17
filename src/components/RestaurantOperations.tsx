import { ChevronsUpDown } from "lucide-react";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { todayInBissau } from "@/hooks/useRestaurantBusinessDay";
import { formatCFA } from "@/lib/format";
import { searchKey } from "@/lib/searchKey";
import { useRestaurantPrint } from "@/components/RestaurantPrintContext";
import { downloadReceiptPdf, printTicket, type RestaurantPrintDocument } from "@/lib/restaurantPrint";
import { whatsappNumber } from "@/lib/whatsapp";
import { RecordedReceiptPhoto, useRecordedReceiptPhotos } from "@/components/RestaurantAiReceiptPhoto";
import { toAiLanguage } from "@/lib/itudoo-ai-pilot-locale";

const selectClass = "h-10 w-full rounded-md border bg-background px-2 text-sm";
type Method = "cash" | "orange_money";

export function useSuppliers(businessId: string) {
  return useQuery({
    queryKey: ["restaurant-suppliers", businessId],
    queryFn: async () => {
      const { data, error } = await supabase.from("restaurant_suppliers").select("id,name,phone,orange_money_phone")
        .eq("business_id", businessId).order("name");
      if (error) throw error;
      return data;
    },
  });
}

function usePurchases(businessId: string, date?: string) {
  return useQuery({
    queryKey: ["restaurant-purchases", businessId, date],
    queryFn: () => readPages(async (from, to) => {
      const query = supabase.from("restaurant_purchases").select("*").eq("business_id", businessId);
      const { data, error } = await (date ? query.eq("purchased_on", date) : query.gt("total", 0))
        .order("purchased_on", { ascending: false }).order("recorded_at", { ascending: false })
        .order("id").range(from, to);
      if (error) throw error;
      return data;
    }),
  });
}

async function readPages<T>(fetchPage: (from: number, to: number) => Promise<T[]>) {
  const size = 500;
  const rows: T[] = [];
  for (let offset = 0; ; offset += size) {
    const page = await fetchPage(offset, offset + size - 1);
    rows.push(...page);
    if (page.length < size) return rows;
  }
}

export function useCatalog(businessId: string) {
  return useQuery({
    queryKey: ["restaurant-products", businessId],
    queryFn: async () => {
      const { data, error } = await supabase.from("restaurant_products").select("*")
        .eq("business_id", businessId).order("name").order("id");
      if (error) throw error;
      return data;
    },
  });
}

function PaymentMethod({ value, onChange, allowCredit }: {
  value: Method | ""; onChange: (value: Method | "") => void; allowCredit?: boolean;
}) {
  const { t } = useTranslation();
  return <label className="block space-y-1 text-sm">
    <span>{t("cashier.method")}</span>
    <select className={selectClass} value={value} onChange={(e) => onChange(e.target.value as Method | "")}>
      {allowCredit && <option value="">{t("restaurantOps.payLater")}</option>}
      <option value="cash">{t("cashier.cash")}</option>
      <option value="orange_money">{t("cashier.orange_money")}</option>
    </select>
  </label>;
}

function QueryStatus({ pending, failed, empty }: { pending: boolean; failed: boolean; empty?: boolean }) {
  const { t } = useTranslation();
  if (failed) return <p role="alert" className="text-sm text-destructive">{t("cashier.loadFailed")}</p>;
  if (pending) return <p role="status" className="text-sm">{t("admin.loading")}</p>;
  if (empty) return <p className="text-sm text-muted-foreground">{t("restaurantOps.empty")}</p>;
  return null;
}

export function RestaurantSuppliers({ businessId }: { businessId: string }) {
  const { t, i18n } = useTranslation();
  const { business } = useRestaurantPrint();
  const qc = useQueryClient();
  const suppliers = useSuppliers(businessId);
  const purchases = usePurchases(businessId);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [orangeMoneyPhone, setOrangeMoneyPhone] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const payments = useQuery({
    queryKey: ["restaurant-supplier-payments", businessId, selected],
    enabled: !!selected,
    queryFn: () => readPages(async (from, to) => {
      const { data, error } = await supabase.from("restaurant_supplier_payments")
        .select("id,purchase_id,payment_amount,payment_method,recorded_at,restaurant_purchases!inner(supplier_id,purchased_on)")
        .eq("business_id", businessId).eq("restaurant_purchases.supplier_id", selected!)
        .order("recorded_at", { ascending: false }).order("id").range(from, to);
      if (error) throw error;
      return data;
    }),
  });
  const [editing, setEditing] = useState<string | null>(null);
  const [payment, setPayment] = useState<{ id: string; amount: string } | null>(null);
  const [method, setMethod] = useState<Method>("cash");
  const request = useRef<{ key: string; id: string }>();
  const resetSupplierForm = () => {
    setName("");
    setPhone("");
    setOrangeMoneyPhone("");
    setEditing(null);
  };
  const save = useMutation({
    mutationFn: async () => {
      const fields = { name: name.trim(), phone: phone.trim() || null, orange_money_phone: orangeMoneyPhone.trim() || null };
      const { error } = editing
        ? await supabase.from("restaurant_suppliers").update(fields).eq("business_id", businessId).eq("id", editing).select("id").single()
        : await supabase.from("restaurant_suppliers").insert({ ...fields, business_id: businessId });
      if (error) throw error;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["restaurant-suppliers", businessId] });
      resetSupplierForm();
    },
    onError: (e) => toast.error(e.message),
  });
  const pay = useMutation({
    mutationFn: async (input: { id: string; amount: number }) => {
      const key = JSON.stringify([input, method]);
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
      const { error } = await supabase.rpc("pay_restaurant_supplier", {
        p_id: request.current.id, p_purchase_id: input.id, p_amount: input.amount, p_method: method,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setPayment(null);
      request.current = undefined;
      void qc.invalidateQueries({ queryKey: ["restaurant-purchases", businessId] });
      void qc.invalidateQueries({ queryKey: ["restaurant-supplier-payments", businessId] });
    },
    onError: (e) => toast.error(e.message),
  });
  const dateTime = new Intl.DateTimeFormat(i18n.language === "kri" ? "pt" : i18n.language, {
    dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Bissau",
  });
  const print = (title: string, ticket: RestaurantPrintDocument) => {
    try {
      printTicket(title, ticket);
    } catch {
      toast.error(t("orderPrint.failed"));
    }
  };

  const supplierForm = <form className={editing ? "grid gap-3" : "grid items-end gap-2 rounded-xl border bg-card p-4 sm:grid-cols-[1fr_1fr_1fr_auto]"} onSubmit={(e) => {
      e.preventDefault();
      if (name.trim() && !save.isPending) save.mutate();
    }}>
      <label className="space-y-1 text-sm">{t("restaurantProducts.name")}<Input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="space-y-1 text-sm">{t("auth.phone")}<Input type="tel" maxLength={40} value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
      <label className="space-y-1 text-sm">{t("restaurantOps.supplierOrangeMoney")}
        <Input type="tel" maxLength={40} value={orangeMoneyPhone} onChange={(e) => setOrangeMoneyPhone(e.target.value)} />
      </label>
      <Button disabled={!name.trim() || save.isPending}>{t(editing ? "common.save" : "restaurantOps.addSupplier")}</Button>
    </form>;

  return <section className="space-y-4">
    <h2 className="text-2xl font-semibold">{t("restaurantOps.suppliers")}</h2>
    {!editing && supplierForm}
    <Dialog open={!!editing} onOpenChange={(open) => {
      if (!open && !save.isPending) resetSupplierForm();
    }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("restaurantOps.editSupplier")}</DialogTitle>
          <DialogDescription className="sr-only">{t("restaurantOps.suppliers")}</DialogDescription>
        </DialogHeader>
        {supplierForm}
      </DialogContent>
    </Dialog>
    <QueryStatus pending={suppliers.isPending || purchases.isPending} failed={suppliers.isError || purchases.isError} empty={suppliers.data?.length === 0} />
    {suppliers.data?.map((supplier) => {
      const entries = purchases.data?.filter((entry) => entry.supplier_id === supplier.id) ?? [];
      const debts = entries.filter((entry) => entry.paid_amount < entry.total);
      const purchased = entries.reduce((total, entry) => total + Number(entry.total), 0);
      const paid = entries.reduce((total, entry) => total + Number(entry.paid_amount), 0);
      const balance = purchased - paid;
      const opened = selected === supplier.id;
      const history = opened ? payments.data : undefined;
      const receipt = history?.find((item) => item.id === receiptId);
      const contact = whatsappNumber(supplier.phone ?? "");
      const statementTitle = t("restaurantOps.supplierStatement");
      const info = [supplier.name, supplier.phone, supplier.orange_money_phone &&
        `${t("restaurantOps.supplierOrangeMoney")} · ${supplier.orange_money_phone}`].filter((value): value is string => !!value);
      const statement: RestaurantPrintDocument = {
        business, meta: info,
        rows: entries.map((entry) => ({
          label: `${t("restaurantOps.purchases")} · ${entry.purchased_on}`,
          value: formatCFA(entry.total),
          detail: `${t("cashier.paid")} ${formatCFA(entry.paid_amount)} · ${t("restaurantOps.balance")} ${formatCFA(entry.total - entry.paid_amount)}`,
        })),
        total: { label: t("restaurantOps.balance"), value: formatCFA(balance) },
        payment: history?.map((item) => ({
          label: `${dateTime.format(new Date(item.recorded_at))} · ${t(`cashier.${item.payment_method}`)}`,
          value: formatCFA(item.payment_amount),
        })),
      };
      const receiptTitle = t("restaurantOps.supplierReceipt");
      const receiptTicket: RestaurantPrintDocument | undefined = receipt && {
        business,
        meta: [supplier.name, dateTime.format(new Date(receipt.recorded_at)), `#${receipt.id}`],
        rows: [
          { label: t("cashier.method"), value: t(`cashier.${receipt.payment_method}`) },
          { label: t("restaurantOps.purchases"), value: receipt.restaurant_purchases.purchased_on },
        ],
        total: { label: t("restaurantOps.payment"), value: formatCFA(receipt.payment_amount) },
      };
      const message = receiptTicket && [
        receiptTitle, business.name, ...receiptTicket.meta ?? [],
        ...receiptTicket.rows.map((row) => `${row.label} · ${row.value}`),
        `${receiptTicket.total?.label} · ${receiptTicket.total?.value}`,
      ].filter(Boolean).join("\n");
      return <article key={supplier.id} className="space-y-3 rounded-xl border bg-card p-4">
        <button type="button" aria-expanded={opened} className="flex w-full flex-wrap items-center justify-between gap-3 text-left"
          onClick={() => { setSelected(opened ? null : supplier.id); setReceiptId(null); setPayment(null); }}>
          <span className="font-semibold">{supplier.name}</span>
          {purchases.isSuccess && <span className="text-right text-sm">
            <span className="block text-muted-foreground">{t("restaurantOps.balance")}</span>
            <strong className="text-lg tabular-nums">{formatCFA(balance)}</strong>
          </span>}
        </button>
        {opened && <div className="space-y-4 border-t pt-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 text-sm">
              {supplier.phone && <p>{t("auth.phone")} · {supplier.phone}</p>}
              {supplier.orange_money_phone && <p>{t("restaurantOps.supplierOrangeMoney")} · {supplier.orange_money_phone}</p>}
              {purchases.isSuccess && <p>{t("restaurantOps.purchases")} {formatCFA(purchased)} · {t("cashier.paid")} {formatCFA(paid)}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={!purchases.isSuccess || !payments.isSuccess}
                onClick={() => print(statementTitle, statement)}>{t("restaurantOps.printSupplierStatement")}</Button>
              <Button size="sm" variant="outline" onClick={() => {
                setEditing(supplier.id); setName(supplier.name); setPhone(supplier.phone ?? "");
                setOrangeMoneyPhone(supplier.orange_money_phone ?? "");
              }}>{t("restaurantOps.editSupplier")}</Button>
            </div>
          </div>
          <h3 className="font-medium">{t("restaurantOps.openSupplierPurchases")}</h3>
          {purchases.isSuccess && !debts.length && <p className="text-sm text-muted-foreground">{t("restaurantOps.empty")}</p>}

        {debts.map((entry) => {
          const remaining = entry.total - entry.paid_amount;
          return <div className="space-y-2 border-t pt-2 text-sm" key={entry.id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{entry.purchased_on} · {t("restaurantOps.balance")} · <strong>{formatCFA(remaining)}</strong></span>
              <Button size="sm" variant="outline" onClick={() => setPayment({ id: entry.id, amount: String(remaining) })}>
                {t("restaurantOps.recordPayment")}
              </Button>
            </div>
            {payment?.id === entry.id && <form className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => {
              e.preventDefault();
              if (!pay.isPending) pay.mutate({ id: entry.id, amount: Number(payment.amount) });
            }}>
              <label>{t("restaurantOps.amount")}<Input required type="number" min="1" max={remaining} value={payment.amount}
                onChange={(e) => setPayment({ ...payment, amount: e.target.value })} /></label>
              <PaymentMethod value={method} onChange={(value) => setMethod(value || "cash")} />
              <Button disabled={pay.isPending}>{t("common.confirm")}</Button>
            </form>}
          </div>;
        })}
          <h3 className="font-medium">{t("restaurantOps.supplierPayments")}</h3>
          <QueryStatus pending={payments.isPending} failed={payments.isError} empty={history?.length === 0} />
          {payments.isError && <Button size="sm" variant="outline" onClick={() => void payments.refetch()}>{t("common.tryAgain")}</Button>}
          {history?.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm">
              <span>{dateTime.format(new Date(item.recorded_at))} · {t(`cashier.${item.payment_method}`)} · <strong>{formatCFA(item.payment_amount)}</strong></span>
              <Button type="button" size="sm" variant="outline" aria-expanded={receiptId === item.id}
                onClick={() => setReceiptId(receiptId === item.id ? null : item.id)}>{t("cashierQueue.viewReceipt")}</Button>
            </div>
          ))}
          {receipt && receiptTicket && <div className="space-y-2 rounded-lg border p-3">
            <p className="font-medium">{receiptTitle} · {formatCFA(receipt.payment_amount)}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => print(receiptTitle, receiptTicket)}>{t("cashierQueue.print")}</Button>
              <Button type="button" size="sm" variant="outline" disabled={downloading} onClick={async () => {
                setDownloading(true);
                try {
                  await downloadReceiptPdf(receiptTitle, receiptTicket, `itudoo-${receipt.id}.pdf`);
                } catch {
                  toast.error(t("cashierQueue.pdfFailed"));
                } finally {
                  setDownloading(false);
                }
              }}>{t("cashierQueue.pdf")}</Button>
              {contact && <Button size="sm" variant="outline" asChild>
                <a href={`https://wa.me/${contact}?text=${encodeURIComponent(message ?? "")}`}
                  target="_blank" rel="noopener noreferrer">{t("restaurantOps.openSupplierWhatsApp")}</a>
              </Button>}
            </div>
          </div>}
        </div>}
      </article>;
    })}
  </section>;
}

export function RestaurantPurchases({ businessId }: { businessId: string }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const products = useCatalog(businessId);
  const suppliers = useSuppliers(businessId);
  const businessDay = todayInBissau();
  const [date, setDate] = useState(businessDay);
  const purchases = usePurchases(businessId, date);
  const purchasePhotos=useRecordedReceiptPhotos(businessId,"purchase",(purchases.data??[]).map(row=>row.id));
  const [supplier, setSupplier] = useState("");
  const [method, setMethod] = useState<Method | "">("");
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [lines, setLines] = useState<{ product_id: string; quantity: string; purchase_weight_kg: string; line_total: string; category: string }[]>([]);
  const request = useRef<{ key: string; id: string }>();
  const save = useMutation({
    mutationFn: async () => {
      const items = lines.map((line) => ({
        product_id: line.product_id, quantity: Number(line.quantity), line_total: Number(line.line_total),
        category: line.category || null,
        ...(line.purchase_weight_kg ? { purchase_weight_kg: Number(line.purchase_weight_kg) } : {}),
      }));
      const key = JSON.stringify([supplier, date, method, items]);
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
      const { error } = await supabase.rpc("record_restaurant_purchase", {
        p_id: request.current.id, p_business_id: businessId, p_supplier_id: supplier, p_date: date,
        p_lines: items, ...(method ? { p_method: method } : {}),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      request.current = undefined;
      setLines([]);
      for (const key of ["restaurant-purchases", "restaurant-products", "restaurant-inventory", "menu-para-manual", "business",
        "restaurant-monthly-spending", "restaurant-recipe", "restaurant-operations-finance", "restaurant-station-finance"]) {
        void qc.invalidateQueries({ queryKey: [key, businessId] });
      }
      toast.success(t("restaurantOps.saved"));
    },
    onError: (e) => toast.error(e.message),
  });
  const updateLine = (id: string, field: "quantity" | "line_total" | "purchase_weight_kg", value: string) =>
    setLines((current) => current.map((line) => line.product_id === id ? { ...line, [field]: value } : line));
  const catalog = products.data ?? [];
  const available = catalog.filter((item) => !lines.some((line) => line.product_id === item.id));
  const total = lines.reduce((sum, line) => sum + Number(line.line_total), 0);

  return <section className="space-y-4">
    <h2 className="text-2xl font-semibold">{t("restaurantOps.purchases")}</h2>
    <form className="space-y-4 rounded-xl border bg-card p-4" onSubmit={(e) => {
      e.preventDefault();
      if (supplier && date && lines.length && !save.isPending) save.mutate();
    }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-sm">{t("cashier.day")}<Input type="date" required max={businessDay} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="space-y-1 text-sm">{t("restaurantOps.suppliers")}
          <select required className={selectClass} value={supplier} onChange={(e) => setSupplier(e.target.value)}>
            <option value="">{t("restaurantOps.selectSupplier")}</option>
            {suppliers.data?.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
        </label>
        <PaymentMethod value={method} onChange={setMethod} allowCredit />
      </div>
      <QueryStatus pending={products.isPending || suppliers.isPending} failed={products.isError || suppliers.isError} />
      <Popover open={productPickerOpen} onOpenChange={setProductPickerOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" className="w-full justify-between" disabled={!available.length}>
            {t("restaurantOps.selectProduct")}
            <ChevronsUpDown className="h-4 w-4 opacity-60" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" aria-label={t("restaurantOps.selectProduct")}
          className="w-[var(--radix-popover-trigger-width)] p-0">
          <Command label={t("manualOrder.searchProducts")} filter={(_id, query, keywords) => Number(searchKey(keywords?.join(" ") ?? "").includes(searchKey(query)))}>
            <CommandInput aria-label={t("manualOrder.searchProducts")} placeholder={t("manualOrder.searchProducts")} />
            <CommandList className="max-h-[min(18rem,var(--radix-popover-content-available-height))]">
              <CommandEmpty>{t("restaurantProducts.empty")}</CommandEmpty>
              {available.map((product) => (
                <CommandItem key={product.id} value={product.id} keywords={[product.name, product.unit]}
                  onSelect={() => {
                    setLines((current) => current.some((line) => line.product_id === product.id) ? current : [...current, {
                      product_id: product.id, quantity: product.purchase_by_weight ? "" : "1", purchase_weight_kg: "", line_total: "", category: product.spending_category ?? "",
                    }]);
                    setProductPickerOpen(false);
                  }}>
                  <span className="min-w-0 break-words">{product.name}</span>
                  <span className="ml-auto shrink-0 pl-3 text-muted-foreground">{product.unit}</span>
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {lines.map((line) => {
        const product = catalog.find((item) => item.id === line.product_id);
        return <div key={line.product_id} className="grid items-end gap-2 border-t pt-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <span className="text-sm font-medium">{product?.name} · {product?.unit}</span>
          {product?.purchase_by_weight && <label className="text-xs">{t("restaurantStock.purchasedWeight")}
            <Input type="number" required min=".001" max="999999" step=".001" value={line.purchase_weight_kg}
              onChange={(e) => updateLine(line.product_id, "purchase_weight_kg", e.target.value)} />
          </label>}
          <label className="text-xs">{t(product?.purchase_by_weight ? "restaurantStock.receivedUnits" : "restaurantOps.quantity")}
            <Input type="number" required min={product?.purchase_by_weight ? "1" : ".001"} max="999999"
              step={product?.purchase_by_weight ? "1" : ".001"} value={line.quantity}
              onChange={(e) => updateLine(line.product_id, "quantity", e.target.value)} />
          </label>
          <label className="text-xs">{t("restaurantOps.purchaseTotal")}
            <Input type="number" required min="0" max="99999999" step="1" value={line.line_total}
              onChange={(e) => updateLine(line.product_id, "line_total", e.target.value)} />
          </label>
          <label className="text-xs">{t("restaurantOps.unitCost")}
            <Input readOnly value={Number(line.quantity) > 0 && line.line_total !== "" ? (Number(line.line_total) / Number(line.quantity)).toFixed(2) : ""} />
          </label>
          <p className="text-sm text-muted-foreground">{t(`restaurantOps.${line.category || "uncategorized"}`)}</p>
          <Button type="button" variant="ghost" onClick={() => setLines(lines.filter((entry) => entry.product_id !== line.product_id))}>{t("common.delete")}</Button>
        </div>;
      })}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <strong>{formatCFA(total)}</strong>
        <Button disabled={save.isPending || !supplier || !lines.length}>{t("restaurantOps.recordPurchase")}</Button>
      </div>
    </form>
    <QueryStatus pending={purchases.isPending} failed={purchases.isError} empty={purchases.data?.length === 0} />
    <div className="space-y-2">
      {purchases.data?.map((purchase) => (
        <details key={purchase.id} className="rounded-lg border bg-card p-3 text-sm">
          <summary className="cursor-pointer font-medium">{purchase.supplier_name} · {formatCFA(purchase.total)} · {t("restaurantOps.balance")} {formatCFA(purchase.total - purchase.paid_amount)}</summary>
          {purchasePhotos.data?.has(purchase.id)&&<RecordedReceiptPhoto businessId={businessId} id={purchase.id} language={toAiLanguage(i18n.resolvedLanguage??i18n.language)}/>}
          {Array.isArray(purchase.lines) && <ul className="mt-2 space-y-1">
            {purchase.lines.map((line, index) => {
              if (!line || typeof line !== "object" || Array.isArray(line)) return null;
              return <li key={index}>{String(line.name)} · {typeof line.purchase_weight_kg === "number"
                ? t("restaurantStock.purchaseEntry", { weight: line.purchase_weight_kg, quantity: line.quantity })
                : `${String(line.quantity)} ${String(line.unit)}`} · {formatCFA(Number(line.subtotal))}</li>;
            })}
          </ul>}
        </details>
      ))}
    </div>
  </section>;
}

export function RestaurantExpenses({ businessId }: { businessId: string }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const businessDay = todayInBissau();
  const [date, setDate] = useState(businessDay);
  const [kind, setKind] = useState("operational");
  const [category, setCategory] = useState("");
  const [month, setMonth] = useState(businessDay.slice(0, 7));
  const spending = useQuery({
    queryKey: ["restaurant-monthly-spending", businessId, month],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_monthly_outflows", {
        p_business_id: businessId, p_month: `${month}-01`,
      });
      if (error) throw error;
      return data;
    },
  });
  const [method, setMethod] = useState<Method>("cash");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const queryKey = ["restaurant-expenses", businessId, date];
  const expenses = useQuery({
    queryKey,
    enabled: !!date,
    queryFn: async () => {
      const { data, error } = await supabase.from("restaurant_expenses").select("*")
        .eq("business_id", businessId).eq("spent_on", date).order("recorded_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const purchases = usePurchases(businessId, date);
  const expensePhotos=useRecordedReceiptPhotos(businessId,"expense",(expenses.data??[]).map(row=>row.id));
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("restaurant_expenses").insert({
        business_id: businessId, spent_on: date, kind, description: description.trim(), amount: Number(amount),
        payment_method: method, category: kind === "operational" && category ? category : null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setAmount(""); setDescription("");
      for (const key of ["restaurant-expenses", "restaurant-monthly-spending", "restaurant-operations-finance", "restaurant-station-finance"]) {
        void qc.invalidateQueries({ queryKey: [key, businessId] });
      }
      toast.success(t("restaurantOps.saved"));
    },
    onError: (e) => toast.error(e.message),
  });
  const monthlyPurchases = spending.data?.filter((row) => row.kind === "purchase") ?? [];
  const monthlyExpenses = spending.data?.filter((row) => row.kind !== "purchase") ?? [];
  const businessTotal = spending.data?.reduce((sum, row) =>
    sum + (row.kind === "purchase" || row.kind === "operational" ? row.amount : 0), 0) ?? 0;
  const consumables = purchases.data?.reduce((sum, purchase) => sum + purchase.consumable_total, 0) ?? 0;
  return <section className="space-y-4">
    <h2 className="text-2xl font-semibold">{t("restaurantOps.expenses")}</h2>
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h3 className="font-semibold">{t("restaurantOps.monthlyOutflows")}</h3>
        <label className="text-sm">{t("restaurantOps.spendingMonth")}
          <Input type="month" value={month} max={businessDay.slice(0, 7)}
            onChange={(event) => setMonth(event.target.value || businessDay.slice(0, 7))} />
        </label>
      </div>
      <QueryStatus pending={spending.isPending} failed={spending.isError} empty={spending.data?.length === 0} />
      {!!spending.data?.length && <>
        <p className="text-sm">{t("restaurantOps.businessSpending")} · <strong>{formatCFA(businessTotal)}</strong></p>
        {!!monthlyPurchases.length && <div>
          <h4 className="text-sm font-semibold">{t("restaurantOps.purchases")}</h4>
          <ul className="divide-y">
            {monthlyPurchases.map((row) => <li key={row.category} className="flex justify-between gap-2 py-2 text-sm">
              <span>{t(`restaurantOps.${row.category ?? "uncategorized"}`)}</span><strong>{formatCFA(row.amount)}</strong>
            </li>)}
          </ul>
        </div>}
        {!!monthlyExpenses.length && <ul className="divide-y">
          {monthlyExpenses.map((row) => <li key={row.kind} className="flex justify-between gap-2 py-2 text-sm">
            <span>{t(`restaurantOps.${row.kind}`)}</span><strong>{formatCFA(row.amount)}</strong>
          </li>)}
        </ul>}
      </>}
    </section>
    <form className="grid items-end gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      if (!save.isPending && description.trim() && Number(amount) > 0) save.mutate();
    }}>
      <label className="space-y-1 text-sm">{t("cashier.day")}<Input type="date" required max={businessDay} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label className="space-y-1 text-sm">{t("restaurantProducts.kind")}
        <select className={selectClass} value={kind} onChange={(e) => { setKind(e.target.value); setCategory(""); }}>
          <option value="operational">{t("restaurantOps.operational")}</option>
          <option value="personal">{t("restaurantOps.personal")}</option>
          <option value="withdrawal">{t("restaurantOps.withdrawal")}</option>
        </select>
      </label>
      {kind === "operational" && <label className="space-y-1 text-sm">{t("restaurantOps.spendingCategory")}
        <select className={selectClass} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">{t("restaurantOps.uncategorized")}</option>
          <option value="bar">{t("restaurantPreparation.bar")}</option>
          <option value="kitchen">{t("restaurantPreparation.kitchen")}</option>
        </select>
      </label>}
      <label className="space-y-1 text-sm sm:col-span-2">{t("restaurantOps.description")}<Input required maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <label className="space-y-1 text-sm">{t("restaurantOps.amount")}<Input required type="number" min="1" max="9999999999999" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <PaymentMethod value={method} onChange={(value) => setMethod(value || "cash")} />
      <Button className="sm:justify-self-start" disabled={save.isPending || !description.trim() || !amount}>{t("restaurantOps.recordExpense")}</Button>
    </form>
    <QueryStatus pending={expenses.isPending || purchases.isPending} failed={expenses.isError || purchases.isError} />
    {purchases.isSuccess && <p className="rounded-lg border p-3 text-sm">{t("restaurantOps.consumables")} · <strong>{formatCFA(consumables)}</strong></p>}
    <div className="divide-y rounded-lg border bg-card px-4">
      {expenses.data?.map((expense) => (
        <div className="flex flex-wrap justify-between gap-2 py-3 text-sm" key={expense.id}>
          <span>{expense.description} · {t(`restaurantOps.${expense.kind}`)}
            {expense.category && ` · ${t(`restaurantOps.${expense.category}`)}`} · {t(`cashier.${expense.payment_method}`)}</span>
          <strong>{formatCFA(expense.amount)}</strong>
          {expensePhotos.data?.has(expense.id)&&<RecordedReceiptPhoto businessId={businessId} id={expense.id} language={toAiLanguage(i18n.resolvedLanguage??i18n.language)}/>}
        </div>
      ))}
    </div>
  </section>;
}

export function RestaurantInventory({ businessId }: { businessId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const catalog = useCatalog(businessId);
  const [search, setSearch] = useState("");
  const [movement, setMovement] = useState<{ productId: string; outflow: boolean } | null>(null);
  const movementRequest = useRef<{ key: string; id: string }>();
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const menu = useQuery({
    queryKey: ["restaurant-inventory", businessId],
    queryFn: async () => {
      const { data, error } = await supabase.from("menu_items").select("id,track_stock,stock_qty").eq("business_id", businessId);
      if (error) throw error;
      return data;
    },
  });
  const update = useMutation({
    mutationFn: async ({ id, track }: { id: string; track?: boolean }) => {
      if (track !== undefined) {
        const { error } = await supabase.from("restaurant_products").update({ track_inventory: track })
          .eq("business_id", businessId).eq("id", id).select("id").single();
        if (error) throw error;
        return;
      }
      const change = movement?.outflow ? -Number(delta) : Number(delta);
      const note = reason.trim();
      const key = JSON.stringify([id, change, note]);
      if (movementRequest.current?.key !== key) movementRequest.current = { key, id: crypto.randomUUID() };
      const { error } = await supabase.rpc("adjust_restaurant_inventory", {
        p_product_id: id, p_delta: change, p_reason: note, p_movement_id: movementRequest.current.id,
      });
      if (error) throw error;
    },
    onSuccess: (_, variables) => {
      movementRequest.current = undefined;
      setMovement(null); setDelta(""); setReason("");
      if (variables.track === undefined) toast.success(t("restaurantOps.saved"));
      for (const key of ["restaurant-products", "restaurant-inventory", "menu-para-manual", "business"]) {
        void qc.invalidateQueries({ queryKey: [key, businessId] });
      }
    },
    onError: (e) => toast.error(e.message),
  });
  function openMovement(productId: string, outflow: boolean) {
    setMovement({ productId, outflow });
    setDelta("");
    setReason(outflow ? t("restaurantStock.defaultOutflowReason") : "");
  }

  const linked = new Map(menu.data?.map((item) => [item.id, item]));
  return <section className="space-y-4">
    <h2 className="text-2xl font-semibold">{t("restaurantOps.inventory")}</h2>
    <p className="text-sm text-muted-foreground">{t("restaurantOps.optionalStock")}</p>
    <Input type="search" aria-label={t("manualOrder.searchProducts")} placeholder={t("manualOrder.searchProducts")}
      value={search} onChange={(e) => setSearch(e.target.value)} />
    <QueryStatus pending={catalog.isPending || menu.isPending} failed={catalog.isError || menu.isError} />
    {menu.isSuccess && catalog.data?.filter((item) => searchKey(item.name).includes(searchKey(search))).map((item) => {
      const menuItem = item.menu_item_id ? linked.get(item.menu_item_id) : undefined;
      const shared = !!menuItem?.track_stock;
      const tracked = shared || item.track_inventory;
      const countUnits = shared || item.purchase_by_weight;
      const active = movement?.productId === item.id ? movement : null;
      const amount = Number(delta);
      const valid = Number.isFinite(amount) && amount !== 0 && Math.abs(amount) <= 999999
        && (!countUnits || Number.isInteger(amount))
        && (!active?.outflow || (amount > 0 && amount <= item.inventory_qty));
      return <article className="space-y-2 rounded-lg border bg-card p-3" key={item.id}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><p className="font-medium">{item.name}</p>
            <p className="text-sm text-muted-foreground">{tracked ? `${shared ? menuItem?.stock_qty ?? 0 : item.inventory_qty} ${item.unit}` : t("restaurantOps.untracked")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!shared && !item.purchase_by_weight && <Button size="sm" variant="outline" disabled={update.isPending} onClick={() => update.mutate({ id: item.id, track: !item.track_inventory })}>
              {t(tracked ? "restaurantOps.stopTracking" : "restaurantOps.track")}
            </Button>}
            {!shared && item.track_inventory && <Button size="sm" disabled={update.isPending || item.inventory_qty <= 0}
              onClick={() => openMovement(item.id, true)}>{t("restaurantStock.recordOutflow")}</Button>}
            {tracked && <Button size="sm" variant="outline" disabled={update.isPending}
              onClick={() => openMovement(item.id, false)}>{t("restaurantOps.adjust")}</Button>}
          </div>
        </div>
        {active && <form className="grid items-end gap-2 sm:grid-cols-[1fr_2fr_auto]" onSubmit={(e) => {
          e.preventDefault();
          if (!update.isPending && valid && reason.trim()) update.mutate({ id: item.id });
        }}>
          <label className="text-sm">
            {active.outflow ? t("restaurantStock.outflowQuantity", { unit: item.unit }) : t("restaurantOps.inventoryDelta")}
            <Input required type="number" disabled={update.isPending} step={countUnits ? "1" : ".001"}
              min={active.outflow ? (countUnits ? 1 : 0.001) : -999999}
              max={active.outflow ? Math.min(item.inventory_qty, 999999) : 999999}
              value={delta} onChange={(e) => setDelta(e.target.value)} />
          </label>
          <label className="text-sm">{t("restaurantOps.description")}
            <Input required maxLength={300} value={reason} disabled={update.isPending} onChange={(e) => setReason(e.target.value)} />
          </label>
          <Button disabled={update.isPending || !valid || !reason.trim()}>{t("common.confirm")}</Button>
        </form>}
      </article>;
    })}
  </section>;
}

type FinancePeriod = {
  received: number;
  outstanding: number;
  withdrawals: number;
  payroll_paid: number;
  sales: number;
  purchases: number;
  consumables: number;
  operating: number;
  personal: number;
  commissions: number;
  known_cost: number;
  unresolved: number;
  result: number | null;
  items: { name: string | null; menu_item: string | null; revenue: number | null; cost: number | null }[];
};

export function RestaurantFinance({ businessId }: { businessId: string }) {
  const { t, i18n } = useTranslation();
  const businessDay = todayInBissau();
  const [period, setPeriod] = useState("all");
  const [start, setStart] = useState(businessDay);
  const [end, setEnd] = useState(businessDay);
  const from = period === "all" ? null : period === "month" ? `${businessDay.slice(0, 7)}-01` : start;
  const to = period === "day" ? start : period === "range" ? end : businessDay;
  const valid = !!to && to <= businessDay && (period !== "range" && period !== "day" || !!from && from <= to);
  const report = useQuery({
    queryKey: ["restaurant-operations-finance", businessId, from, to],
    enabled: valid,
    refetchInterval: 15000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_finance_period", {
        p_business_id: businessId, p_from: from, p_to: to,
      });
      if (error) throw error;
      return data as FinancePeriod;
    },
  });
  const productSales = useQuery({
    queryKey: ["restaurant-product-sales", businessId, from, to],
    enabled: valid,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_product_sales", {
        p_business_id: businessId, p_from: from, p_to: to,
      });
      if (error) throw error;
      return data;
    },
  });
  const stationReport = useQuery({
    queryKey: ["restaurant-station-finance", businessId, from, to],
    enabled: valid,
    refetchInterval: 15000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_station_finance", {
        p_business_id: businessId, p_from: from, p_to: to,
      });
      if (error) throw error;
      return data;
    },
  });
  const data = report.data;
  const totals = data && [
    ["registeredSales", data.sales], ["recordedCollections", data.received],
    ["creditBalance", data.outstanding], ["incomingCosts", data.purchases],
    ["knownCosts", data.known_cost], ["operational", data.operating],
    ["consumables", data.consumables], ["commissions", data.commissions], ["personal", data.personal],
    ["payrollPaid", data.payroll_paid], ["withdrawal", data.withdrawals],
  ] as const;

  return <section className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h2 className="text-2xl font-semibold">{t("restaurantOps.finance")}</h2>
      <label className="text-sm">{t("restaurantCompact.period")}
        <select className={selectClass} value={period} onChange={(event) => setPeriod(event.target.value)}>
          <option value="all">{t("restaurantOps.sinceStart")}</option>
          <option value="month">{t("restaurantOps.currentMonth")}</option>
          <option value="day">{t("cashier.day")}</option>
          <option value="range">{t("restaurantCompact.range")}</option>
        </select>
      </label>
    </div>
    {(period === "day" || period === "range") && <div className="flex flex-wrap gap-3">
      <label className="text-sm">{t(period === "day" ? "cashier.day" : "restaurantOps.rangeStart")}
        <Input type="date" max={businessDay} value={start} onChange={(event) => setStart(event.target.value)} />
      </label>
      {period === "range" && <label className="text-sm">{t("restaurantCompact.through")}
        <Input type="date" min={start} max={businessDay} value={end} onChange={(event) => setEnd(event.target.value)} />
      </label>}
    </div>}
    {valid ? <QueryStatus failed={report.isError} pending={report.isPending} />
      : <p role="alert" className="text-sm">{t("restaurantOps.invalidDates")}</p>}
    {valid && <section className="space-y-2">
      <h3 className="font-semibold">{t("restaurantStationFinance.title")}</h3>
      <QueryStatus failed={stationReport.isError} pending={stationReport.isPending} />
      {!!stationReport.data?.length && <>
        <p className="text-sm text-muted-foreground">{t("restaurantStationFinance.mixedOrders")}</p>
        <div className="grid gap-2 lg:grid-cols-3">
          {stationReport.data.filter((row) => row.station !== "unassigned" || row.revenue > 0
            || row.purchases > 0 || row.expenses > 0).map((row) => (
            <article key={row.station} className="space-y-2 rounded-lg border bg-card p-3">
              <h4 className="font-semibold">{t(row.station === "unassigned"
                ? "restaurantStationFinance.unassigned" : `restaurantPreparation.${row.station}`)}</h4>
              <dl className="space-y-1 text-sm">
                <div className="flex justify-between gap-2"><dt>{t("restaurantPreparation.soldOrders")}</dt><dd>{row.sold_orders.toLocaleString(i18n.language)}</dd></div>
                <div className="flex justify-between gap-2"><dt>{t("restaurantPreparation.soldUnits")}</dt><dd>{row.sold_units.toLocaleString(i18n.language)}</dd></div>
                <div className="flex justify-between gap-2 font-semibold"><dt>{t("restaurantPreparation.totalSold")}</dt><dd>{formatCFA(row.revenue)}</dd></div>
                <div className="flex justify-between gap-2 border-t pt-1">
                  <dt>{t("restaurantOps.purchases")} ({row.purchase_count.toLocaleString(i18n.language)})</dt><dd>{formatCFA(row.purchases)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>{t("restaurantOps.expenses")} ({row.expense_count.toLocaleString(i18n.language)})</dt><dd>{formatCFA(row.expenses)}</dd>
                </div>
                <div className="flex justify-between gap-2 font-semibold"><dt>{t("restaurantStationFinance.totalSpending")}</dt><dd>{formatCFA(row.purchases + row.expenses)}</dd></div>
              </dl>
            </article>
          ))}
        </div>
      </>}
    </section>}
    {valid && data && <>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {totals?.map(([key, amount]) => <div key={key} className="rounded-lg border bg-card p-3">
          <p className="text-sm text-muted-foreground">{t(`restaurantOps.${key}`)}</p>
          <strong>{formatCFA(amount)}</strong>
        </div>)}
      </div>
      <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
        <p className="font-semibold">{t("restaurantOps.estimatedResult")}</p>
        {data.result === null ? <p className="text-sm text-muted-foreground">{t("restaurantOps.costsPending")}</p>
          : <strong className="text-xl">{formatCFA(data.result)}</strong>}
      </div>
      {data.items.length > 0 && <h3 className="font-semibold">{t("restaurantRecipes.salesMargins")}</h3>}
      {data.items.length > 0 && <ul className="divide-y rounded-lg border bg-card px-4">
        {data.items.map((item, index) => <li key={`${item.menu_item}-${index}`} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
          <span>{item.name}</span>
          <span>{item.revenue === null ? "—" : formatCFA(item.revenue)} · {item.cost === null || item.revenue === null
            ? "—" : formatCFA(item.revenue - item.cost)}</span>
        </li>)}
      </ul>}
    </>}
    {valid && <section className="space-y-2">
      <h3 className="font-semibold">{t("restaurantRecipes.bestSellers")}</h3>
      <QueryStatus pending={productSales.isPending} failed={productSales.isError} empty={productSales.data?.length === 0} />
      {!!productSales.data?.length && <ol className="divide-y rounded-lg border bg-card px-4">
        {productSales.data.map((item) => <li key={item.product_key} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 text-sm">
          <span className="font-medium">{item.name}</span>
          <span>{t("restaurantRecipes.unitsSold", { quantity: item.sold_units })} · {formatCFA(Math.round(item.revenue))}</span>
        </li>)}
      </ol>}
    </section>}
  </section>;
}
