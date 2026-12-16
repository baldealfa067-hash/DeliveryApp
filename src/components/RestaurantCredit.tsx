import { useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Download, Plus, Search, Trash2 } from "lucide-react";
import { todayInBissau } from "@/hooks/useRestaurantBusinessDay";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { formatCFA } from "@/lib/format";
import { searchKey } from "@/lib/searchKey";
import { creditCustomersFromEntries, creditPhone, matchesCreditCustomer, validCreditPhone, type CreditCustomerEntry } from "@/lib/restaurantCreditCustomers";
import { downloadReceiptPdf } from "@/lib/restaurantPrint";
import type { Order } from "@/hooks/useOrders";
import { useRestaurantPrint } from "@/components/RestaurantPrintContext";
import type { Database, Json } from "@/integrations/supabase/types";

export function RestaurantCreditAction({ businessId, userId, orderIds, total, initialName, initialPhone, settlement, disabled, onRecorded }: {
  businessId: string; userId?: string; orderIds: string[]; total: number; initialName?: string | null; initialPhone?: string | null; settlement?: Pick<Order,"id"|"order_number">; disabled?: boolean; onRecorded?: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [due, setDue] = useState("");
  const [split, setSplit] = useState<"full" | "items" | "amount">("full");
  const [receivedText, setReceivedText] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"" | "cash" | "orange_money">("");
  const [selectedUnits, setSelectedUnits] = useState<Record<number,string>>({});
  const [snapshotRequest, setSnapshotRequest] = useState<string>();
  const snapshot = useQuery({
    queryKey: ["restaurant-order-credit-snapshot", businessId, userId, settlement?.id, snapshotRequest],
    enabled: open && !!settlement && !!snapshotRequest, gcTime: 0, retry: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false, staleTime: Infinity,
    queryFn: async ({signal}) => {
      if (!settlement) throw new Error(t("cashier.loadFailed"));
      const {data,error}=await supabase.rpc("get_restaurant_order_credit_snapshot",{
        p_business_id:businessId,p_order_id:settlement.id,
      }).abortSignal(signal);
      if(error)throw error;
      const x=data as {updated_at?: string; total?: number; items?: Order["items"]} | null;
      if (!x || typeof x.updated_at !== "string" || !x.updated_at || typeof x.total !== "number"
          || !Number.isFinite(x.total) || x.total<=0 || !Array.isArray(x.items)) throw new Error(t("cashier.loadFailed"));
      return { updated_at:x.updated_at,total:x.total,items:x.items };
    },
  });
  const currentTotal=settlement ? snapshot.data?.total ?? 0 : total;
  const request = useRef<{ key: string; id: string }>();
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [query, setQuery] = useState("");
  const [selectedPhone, setSelectedPhone] = useState("");
  const customers = useQuery({
    queryKey: ["restaurant-credit-customer-picker", businessId, userId],
    enabled: open && mode === "existing" && !!userId,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const pageSize = 500;
      const entries: CreditCustomerEntry[] = [];
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await supabase.from("restaurant_customer_credit")
          .select("customer_name,customer_phone,total,paid_amount")
          .eq("business_id", businessId).not("customer_phone", "is", null)
          .order("recorded_at", { ascending: false }).order("id", { ascending: false })
          .range(offset, offset + pageSize - 1).abortSignal(signal);
        if (error) throw error;
        entries.push(...data);
        if (data.length < pageSize) break;
      }
      return creditCustomersFromEntries(entries);
    },
  });
  const selected = customers.data?.find((customer) => customer.phone === selectedPhone);
  const matches = customers.data?.filter((customer) => matchesCreditCustomer(customer, query)) ?? [];
  const customerName = mode === "existing" ? selected?.name ?? "" : name.trim();
  const customerPhone = mode === "existing" ? selected?.phone ?? "" : creditPhone(phone);
  const creditLines = Object.entries(selectedUnits).map(([key, quantity]) => ({ item_index: Number(key), quantity: Number(quantity) }));
  const validItems = creditLines.length > 0 && creditLines.every(({ item_index, quantity }) => {
    const item = snapshot.data?.items[item_index];
    return !!item && !item.complimentary && item.price > 0 && Number.isInteger(quantity) && quantity > 0 && quantity <= item.qty;
  });
  const selectedValue = validItems ? creditLines.reduce((n, line) => n+line.quantity*(snapshot.data?.items[line.item_index]?.price ?? 0),0) : 0;
  const receivedNow = split === "items" ? currentTotal-selectedValue : split === "amount" ? Number(receivedText) : 0;
  const debt = currentTotal-receivedNow;
  const splitValid = !settlement || (!!snapshot.data && !snapshot.isError && Number.isInteger(receivedNow) && receivedNow >= 0 && debt > 0 &&
    (split === "full" || (split === "items" && validItems) || (split === "amount" && receivedText !== "" && receivedNow > 0)));
  const valid = splitValid && (receivedNow === 0 || paymentMethod !== "") && !!customerName && validCreditPhone(customerPhone)
    && (mode === "new" || (!customers.isFetching && !customers.isError));
  const save = useMutation({
    mutationFn: async () => {
      const args = {
        p_business_id: businessId, p_order_ids: orderIds, p_total: total,
        p_name: customerName, p_phone: customerPhone, ...(due ? { p_due: due } : {}),
      };
      if (settlement) {
        if(!valid || !snapshot.data) throw new Error(t("cashier.loadFailed"));
        const payload = {
          p_business_id: businessId, p_order_id: settlement.id, p_expected_updated_at: snapshot.data.updated_at,
          p_total: snapshot.data.total, p_received: receivedNow, p_method: receivedNow > 0 ? paymentMethod : "",
          p_name: customerName, p_phone: customerPhone, ...(due ? {p_due:due} : {}),
          ...(split === "items" ? {p_credit_lines:creditLines} : {}),
        };
        const key = JSON.stringify(payload);
        if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
        const { error } = await supabase.rpc("settle_restaurant_order_with_credit",{p_id:request.current.id,...payload});
        if (error) throw error;
        return;
      }
      const key = JSON.stringify(args);
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
      const { error } = await supabase.rpc("record_restaurant_customer_credit", { p_id: request.current.id, ...args });
      if (error) throw error;
    },
    onSuccess: async () => {
      const operationalLists = ["business-orders", "restaurant-cashier-queue"];
      await Promise.all(operationalLists.map((key) => qc.cancelQueries({ queryKey: [key, businessId] })));
      const moved = new Set(orderIds);
      for (const key of operationalLists) {
        qc.setQueriesData<{ id: string }[]>({ queryKey: [key, businessId] },
          (orders) => orders?.filter((order) => !moved.has(order.id)));
      }
      setOpen(false); request.current = undefined;
      for (const key of ["restaurant-customer-credit", "restaurant-credit-customer-picker", "business-orders", "restaurant-cashier-queue", "restaurant-cashier-sessions", "restaurant-cashier", "restaurant-tables", "restaurant-pos-sales", "business-sales-stats", "business-daily-sales"]) {
        void qc.invalidateQueries({ queryKey: [key, businessId] });
      }
      toast.success(t("restaurantOps.saved"));
      onRecorded?.();
    },
    onError: (e) => {
      void qc.invalidateQueries({ queryKey: ["business-orders", businessId] });
      toast.error(e.message);
    },
  });
  if (total <= 0 || !orderIds.length) return null;
  return <Dialog open={open} onOpenChange={(value) => {
    if (save.isPending) return;
    if (value) {
      setName(initialName ?? ""); setPhone(initialPhone ?? ""); setDue("");
      setMode("new"); setQuery(""); setSelectedPhone("");
      setSplit("full"); setReceivedText(""); setSelectedUnits({}); setPaymentMethod("");
      if(settlement)setSnapshotRequest(crypto.randomUUID());
    }
    setOpen(value);
  }}>
    <DialogTrigger asChild><Button type="button" variant="outline" disabled={disabled}>{t(settlement ? "restaurantOps.payOrCreditOrder" : "restaurantOps.recordCredit")}</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{t(settlement ? "restaurantOps.payOrCreditOrder" : "restaurantOps.recordCredit")}</DialogTitle>
        <DialogDescription>{settlement && `#${settlement.order_number} · `}{settlement && !snapshot.data ? t("common.loading") : formatCFA(currentTotal)}</DialogDescription>
      </DialogHeader>
      <form className="space-y-3" onSubmit={(e) => {
        e.preventDefault();
        if (valid && !save.isPending) save.mutate();
      }}>
        {settlement && snapshot.isError && <div role="alert" className="space-y-2">
          <p>{t("cashier.loadFailed")}</p>
          <Button type="button" variant="outline" onClick={()=>void snapshot.refetch()}>{t("common.tryAgain")}</Button>
        </div>}
        {settlement && snapshot.data && <fieldset disabled={save.isPending} className="space-y-3 rounded-md border p-3">
          <legend className="px-1 font-medium">{t("restaurantOps.creditSettlementMode")}</legend>
          <select className="w-full rounded-md border bg-background p-2" aria-label={t("restaurantOps.creditSettlementMode")}
            value={split} onChange={event=>setSplit(event.target.value as typeof split)}>
            <option value="full">{t("restaurantOps.creditWholeOrder")}</option>
            <option value="items">{t("restaurantOps.creditItems")}</option>
            <option value="amount">{t("restaurantOps.creditPartial")}</option>
          </select>
          {split === "items" && <div className="max-h-52 space-y-2 overflow-auto">
            <p className="text-sm text-muted-foreground">{t("restaurantOps.creditItemsHelp")}</p>
            {snapshot.data.items.map((item, index) => {
              if (item.complimentary || item.price===0) return <p key={index}>{item.name} × {item.qty} · {t("orderPrint.complimentary")}</p>;
              const creditQty = Number(selectedUnits[index] ?? 0);
              const lineIsValid = Number.isInteger(creditQty) && creditQty >= 0 && creditQty <= item.qty;
              return <div key={index} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={selectedUnits[index] !== undefined} onChange={event => {
                    const checked=event.target.checked;
                    setSelectedUnits(previous=>{
                      const next={...previous};
                      if(checked) next[index]=String(item.qty); else delete next[index];
                      return next;
                    });
                  }} />{item.name} × {item.qty} · {formatCFA(item.price*item.qty)}
                </label>
                {selectedUnits[index] !== undefined && item.qty > 1 && <Input type="number" min={1} max={item.qty} step={1}
                  aria-label={t("restaurantGroup.quantityForItem",{name:item.name})} className="w-24" value={selectedUnits[index]}
                  onChange={event=>{const value=event.target.value;setSelectedUnits(previous=>({...previous,[index]:value}));}} />}
                {lineIsValid && <p className="w-full text-xs text-muted-foreground">
                  {creditQty>0 && t("restaurantOps.creditUnits",{count:creditQty})}
                  {creditQty>0 && creditQty<item.qty && " · "}
                  {creditQty<item.qty && t("restaurantOps.receivedUnits",{count:item.qty-creditQty})}
                </p>}
              </div>;
            })}
          </div>}
          {split === "amount" && <label className="block">{t("cashier.received")}
            <Input inputMode="numeric" maxLength={9} value={receivedText} onChange={event=>setReceivedText(event.target.value.replace(/\D/g,""))} />
          </label>}
          {splitValid && receivedNow>0 && <label className="block">{t("cashier.method")}
            <select className="block w-full rounded-md border bg-background p-2" value={paymentMethod} onChange={event=>setPaymentMethod(event.target.value as typeof paymentMethod)}>
              <option value="">{t("restaurantOps.chooseInitialPaymentMethod")}</option>
              <option value="cash">{t("cashier.cash")}</option>
              <option value="orange_money">{t("cashier.orange_money")}</option>
            </select>
          </label>}
          {splitValid && <dl aria-live="polite" className="grid grid-cols-2 gap-1 text-sm">
            <dt>{t("cashier.received")}</dt><dd className="text-right">{formatCFA(receivedNow)}</dd>
            <dt className="font-semibold">{t("restaurantOps.creditRemaining")}</dt><dd className="text-right font-semibold">{formatCFA(debt)}</dd>
          </dl>}
          {splitValid && receivedNow>0 && <p className="text-xs text-muted-foreground">{t("restaurantOps.creditPartialDisclosure")}</p>}
        </fieldset>}
        {!!userId && <div className="grid grid-cols-2 gap-2">
          <Button type="button" disabled={save.isPending} aria-pressed={mode === "existing"}
            variant={mode === "existing" ? "default" : "outline"} onClick={() => setMode("existing")}>
            {t("restaurantOps.existingCreditCustomer")}
          </Button>
          <Button type="button" disabled={save.isPending} aria-pressed={mode === "new"}
            variant={mode === "new" ? "default" : "outline"} onClick={() => setMode("new")}>
            {t("restaurantOps.newCreditCustomer")}
          </Button>
        </div>}
        {mode === "existing" ? <div className="space-y-2">
          {selected ? <div className="space-y-2 rounded-md border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><p className="font-semibold">{selected.name}</p><p className="text-muted-foreground">{selected.phone}</p></div>
              <Button type="button" size="sm" variant="outline" disabled={save.isPending}
                onClick={() => setSelectedPhone("")}>{t("restaurantOps.changeCreditCustomer")}</Button>
            </div>
            <dl className="space-y-1 border-t pt-2">
              <div className="flex justify-between gap-2"><dt>{t("restaurantOps.balance")}</dt><dd>{formatCFA(selected.balance)}</dd></div>
              <div className="flex justify-between gap-2 font-semibold">
                <dt>{t("restaurantOps.balanceAfterCredit")}</dt><dd>{formatCFA(selected.balance + debt)}</dd>
              </div>
            </dl>
          </div> : <>
            <Input type="search" value={query} aria-label={t("restaurantOps.searchCustomer")}
              placeholder={t("restaurantOps.searchCustomer")} onChange={(event) => setQuery(event.target.value)} />
            {customers.isPending && <p role="status" className="text-sm text-muted-foreground">{t("admin.loading")}</p>}
            {customers.isSuccess && !matches.length && <p className="text-sm text-muted-foreground">{t("restaurantOps.noCreditCustomers")}</p>}
            {customers.isSuccess && !!matches.length && <ul className="max-h-52 divide-y overflow-y-auto rounded-md border">
              {matches.slice(0, 50).map((customer) => <li key={customer.phone}>
                <button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted"
                  onClick={() => setSelectedPhone(customer.phone)}>
                  <span className="min-w-0 break-words"><strong className="block">{customer.name}</strong>
                    <span className="text-muted-foreground">{customer.phone}</span></span>
                  <span className="shrink-0">{formatCFA(customer.balance)}</span>
                </button>
              </li>)}
            </ul>}
            {matches.length > 50 && <p className="text-xs text-muted-foreground">{t("restaurantOps.refineCreditCustomers")}</p>}
          </>}
          {customers.isError && <div className="flex items-center gap-2 text-sm">
            <p role="alert">{t("cashier.loadFailed")}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void customers.refetch()}>{t("appendItems.retry")}</Button>
          </div>}
        </div> : <>
          <label className="block space-y-1 text-sm">{t("restaurantOps.customer")}
            <Input required maxLength={120} disabled={save.isPending} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="block space-y-1 text-sm">{t("auth.phone")}
            <Input required type="tel" maxLength={40} disabled={save.isPending} value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
        </>}
        <label className="block space-y-1 text-sm">{t("restaurantOps.dueDate")}
          <Input type="date" disabled={save.isPending} value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <Button className="w-full" disabled={!valid || save.isPending}>{t("common.confirm")}</Button>
      </form>
    </DialogContent>
  </Dialog>;
}

const emptyHistoricalCredit = { name: "", paidBefore: "", phone: "", originalDate: "", due: "", note: "" };
const maxCreditAmount = 9_999_999_999_999;
const maxItemQuantity = 999_999;
const firstCreditItem = { id: "first", name: "", quantity: "1", unitPrice: "" };
type CreditItemDraft = typeof firstCreditItem;
type CreditEntry = Database["public"]["Tables"]["restaurant_customer_credit"]["Row"];

function HistoricalCreditAction({ businessId, onRecorded }: { businessId: string; onRecorded: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyHistoricalCredit);
  const [items, setItems] = useState([firstCreditItem]);
  const request = useRef<{ key: string; id: string }>();
  const menu = useQuery({
    queryKey: ["restaurant-product-menu", businessId],
    enabled: open,
    select: (products) => [...new Set(products.map(({ name }) => name.trim()).filter(Boolean))],
    queryFn: async () => {
      const { data, error } = await supabase.from("menu_items").select("id,name")
        .eq("business_id", businessId).order("name");
      if (error) throw error;
      return data;
    },
  });
  const lines = items.map((item) => ({
    name: item.name.trim(), quantity: Number(item.quantity), unit_price: Number(item.unitPrice),
  }));
  const itemValuesValid = lines.every((line, index) => !!line.name && Number.isInteger(line.quantity)
    && line.quantity >= 1 && line.quantity <= maxItemQuantity && items[index].unitPrice !== ""
    && Number.isSafeInteger(line.unit_price) && line.unit_price >= 0 && line.unit_price <= maxCreditAmount);
  const total = lines.reduce((sum, line) => sum + line.quantity * line.unit_price, 0);
  const paidBefore = Number(form.paidBefore);
  const balance = total - paidBefore;
  const today = todayInBissau();
  const phone = form.phone.trim();
  const validAmounts = Number.isSafeInteger(total) && total <= maxCreditAmount
    && Number.isSafeInteger(paidBefore) && paidBefore >= 0 && balance > 0;
  const valid = !!form.name.trim() && itemValuesValid && validAmounts
    && (!phone || /^[+]?[0-9]{7,15}$/.test(phone.replace(/[\s()-]/g, ""))) && (!form.originalDate || form.originalDate <= today);

  function update(field: keyof typeof emptyHistoricalCredit, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function updateItem(id: string, field: "name" | "quantity" | "unitPrice", value: string) {
    setItems((current) => current.map((item) => item.id === id ? { ...item, [field]: value } : item));
  }

  const save = useMutation({
    mutationFn: async () => {
      const args = {
        p_business_id: businessId, p_name: form.name.trim(), p_items: lines, p_paid_before: paidBefore,
        ...(phone ? { p_phone: phone.replace(/[\s()-]/g, "") } : {}),
        ...(form.originalDate ? { p_historical_on: form.originalDate } : {}),
        ...(form.due ? { p_due: form.due } : {}),
        ...(form.note.trim() ? { p_note: form.note.trim() } : {}),
      };
      const key = JSON.stringify(args);
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
      const { error } = await supabase.rpc("record_restaurant_historical_credit", { p_id: request.current.id, ...args });
      if (error) throw error;
    },
    onSuccess: () => {
      request.current = undefined;
      setForm(emptyHistoricalCredit);
      setItems([firstCreditItem]);
      setOpen(false);
      onRecorded();
      for (const key of ["restaurant-customer-credit", "restaurant-credit-customer-picker", "restaurant-operations-finance"]) {
        void qc.invalidateQueries({ queryKey: [key, businessId] });
      }
      toast.success(t("restaurantCreditHistory.saved"));
    },
    onError: (error) => toast.error(error.message),
  });

  return <Dialog open={open} onOpenChange={(value) => { if (!save.isPending) setOpen(value); }}>
    <DialogTrigger asChild><Button type="button" className="gap-2">
      <Plus aria-hidden className="h-4 w-4" />{t("restaurantCreditHistory.record")}
    </Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{t("restaurantCreditHistory.record")}</DialogTitle>
        <DialogDescription>{t("restaurantCreditHistory.hint")}</DialogDescription>
      </DialogHeader>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (valid && !save.isPending) save.mutate();
      }}>
        <fieldset disabled={save.isPending} className="grid gap-3">
          <label className="block space-y-1 text-sm">{t("restaurantOps.customer")}
            <Input required maxLength={120} value={form.name} onChange={(event) => update("name", event.target.value)} />
          </label>
          <section className="space-y-2 border-t pt-3">
            <h3 className="font-semibold">{t("restaurantCreditHistory.items")}</h3>
            {items.map((item, index) => <CreditItemFields key={item.id} item={item} menuNames={menu.data ?? []}
              index={index} update={updateItem}
              onRemove={items.length > 1 ? () => setItems((current) => current.filter((entry) => entry.id !== item.id)) : undefined} />)}
            <Button type="button" variant="outline" disabled={items.length >= 100} className="gap-2"
              onClick={() => setItems((current) => [...current, { ...firstCreditItem, id: crypto.randomUUID() }])}>
              <Plus aria-hidden className="h-4 w-4" />{t("restaurantCreditHistory.addItem")}
            </Button>
          </section>
          <label className="block space-y-1 text-sm">{t("restaurantCreditHistory.paidBefore")}
            <Input type="number" min="0" max={total > 0 ? Math.min(total - 1, maxCreditAmount) : 0} step="1"
              value={form.paidBefore} onChange={(event) => update("paidBefore", event.target.value)} />
          </label>
          <dl className="space-y-1 rounded-lg bg-muted p-3 text-sm">
            <div className="flex justify-between gap-2"><dt>{t("restaurantCreditHistory.itemsTotal")}</dt>
              <dd>{Number.isSafeInteger(total) && total <= maxCreditAmount ? formatCFA(total) : "—"}</dd></div>
            <div className="flex justify-between gap-2"><dt>{t("restaurantCreditHistory.outstandingAmount")}</dt>
              <dd className="font-semibold">{itemValuesValid && validAmounts ? formatCFA(balance) : "—"}</dd></div>
          </dl>
          <label className="block space-y-1 text-sm">{t("restaurantCreditHistory.phone")}
            <Input type="tel" maxLength={40} value={form.phone} onChange={(event) => update("phone", event.target.value)} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-sm">{t("restaurantCreditHistory.originalDate")}
              <Input type="date" max={today} value={form.originalDate} onChange={(event) => update("originalDate", event.target.value)} />
            </label>
            <label className="block space-y-1 text-sm">{t("restaurantOps.dueDate")}
              <Input type="date" value={form.due} onChange={(event) => update("due", event.target.value)} />
            </label>
          </div>
          <label className="block space-y-1 text-sm">{t("restaurantCreditHistory.reference")}
            <Input maxLength={300} value={form.note} onChange={(event) => update("note", event.target.value)} />
          </label>
          <Button disabled={!valid || save.isPending}>{t("common.save")}</Button>
        </fieldset>
      </form>
    </DialogContent>
  </Dialog>;
}

function CreditItemFields({ item, index, menuNames, update, onRemove }: {
  item: CreditItemDraft; index: number; menuNames: string[];
  update: (id: string, field: "name" | "quantity" | "unitPrice", value: string) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const [catalogOpen, setCatalogOpen] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const catalogId = useId();
  return <div role="group" aria-label={t("restaurantCreditHistory.itemLine", { number: index + 1 })}
    className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 rounded-lg border p-2">
    <div className="col-span-full space-y-1">
      <label className="block text-sm" htmlFor={nameId}>{t("restaurantCreditHistory.item")}</label>
      <div className="flex gap-2">
        <Input id={nameId} ref={nameInput} className="min-w-0" required maxLength={120} value={item.name}
          onChange={(event) => update(item.id, "name", event.target.value)} />
        <Button type="button" variant="outline" className="shrink-0 gap-2" aria-expanded={catalogOpen}
          aria-controls={catalogId} aria-label={t("restaurantOps.selectProduct")}
          onClick={() => setCatalogOpen((current) => !current)}>
          <Search aria-hidden className="h-4 w-4" />
          <span className="hidden sm:inline">{t("restaurantOps.selectProduct")}</span>
        </Button>
      </div>
      <div id={catalogId} hidden={!catalogOpen} onKeyDown={(event) => {
        if (event.key === "Enter") event.preventDefault();
      }}>
        {catalogOpen && <Command className="border" label={t("manualOrder.searchProducts")}
          filter={(name, query) => Number(searchKey(name).includes(searchKey(query)))}>
          <CommandInput autoFocus aria-label={t("manualOrder.searchProducts")} placeholder={t("manualOrder.searchProducts")} />
          <CommandList className="max-h-44 overscroll-contain">
            <CommandEmpty>{t("restaurantProducts.empty")}</CommandEmpty>
            {menuNames.map((name) => <CommandItem key={name} value={name} className="break-words [overflow-wrap:anywhere]"
              onSelect={() => {
                update(item.id, "name", name);
                setCatalogOpen(false);
                nameInput.current?.focus();
              }}>{name}</CommandItem>)}
          </CommandList>
        </Command>}
      </div>
    </div>
    <label className="text-sm">{t("restaurantOps.quantity")}
      <Input type="number" required min="1" max={maxItemQuantity} step="1" value={item.quantity}
        onChange={(event) => update(item.id, "quantity", event.target.value)} />
    </label>
    <label className="text-sm">{t("restaurantCreditHistory.unitPrice")}
      <Input type="number" required min="0" max={maxCreditAmount} step="1" value={item.unitPrice}
        onChange={(event) => update(item.id, "unitPrice", event.target.value)} />
    </label>
    {onRemove && <Button type="button" variant="ghost" size="icon" onClick={onRemove}
      aria-label={t("restaurantCreditHistory.removeItem", { number: index + 1 })}><Trash2 aria-hidden className="h-4 w-4" /></Button>}
  </div>;
}

function historicalItems(value: Json) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((line) => {
    if (!line || typeof line !== "object" || Array.isArray(line)
      || typeof line.name !== "string" || typeof line.quantity !== "number"
      || typeof line.unit_price !== "number" || typeof line.subtotal !== "number") return [];
    const orderNumber = typeof line.source_order_number === "number"
      && Number.isSafeInteger(line.source_order_number) && line.source_order_number > 0
      ? line.source_order_number : null;
    const orderTime = typeof line.source_order_at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(line.source_order_at)
      ? Date.parse(`${line.source_order_at}Z`) : NaN;
    return [{
      name: line.name, quantity: line.quantity, unitPrice: line.unit_price, subtotal: line.subtotal,
      orderNumber, orderTime: Number.isFinite(orderTime) ? orderTime : null,
    }];
  });
}

function HistoricalCreditItems({ entry }: { entry: CreditEntry }) {
  const { t, i18n } = useTranslation();
  const { business } = useRestaurantPrint();
  const items = historicalItems(entry.historical_items);
  if (!items.length) return null;
  const total = items.reduce((sum, item) => sum + item.subtotal, 0);
  const collectedBefore = total - entry.total;
  const amounts = [
    { label: t("restaurantCreditHistory.itemsTotal"), value: formatCFA(total) },
    { label: t("restaurantCreditHistory.paidBeforeDetail"), value: formatCFA(collectedBefore) },
    { label: t("restaurantCreditHistory.paidHere"), value: formatCFA(entry.paid_amount) },
  ];
  const balance = formatCFA(entry.total - entry.paid_amount);
  const title = t("restaurantCreditHistory.proofTitle");
  const groupedItems = new Map<number | null, typeof items>();
  for (const item of items) {
    const group = groupedItems.get(item.orderNumber);
    if (group) group.push(item);
    else groupedItems.set(item.orderNumber, [item]);
  }
  const orderDate = new Intl.DateTimeFormat(i18n.language, {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "UTC",
  });
  const groups = Array.from(groupedItems, ([number, lines]) => {
    const time = lines[0].orderTime;
    const date = time === null ? t("restaurantCreditHistory.dateUnavailable") : orderDate.format(time);
    return {
      number, lines,
      label: number === null ? null : `${t("restaurantCreditHistory.orderLine", { number })} · ${date}`,
      subtotal: formatCFA(lines.reduce((sum, line) => sum + line.subtotal, 0)),
    };
  });

  async function download() {
    const details = [entry.customer_name, entry.customer_phone, entry.historical_note].filter((text): text is string => !!text);
    if (entry.historical_on) {
      details.push(new Intl.DateTimeFormat(i18n.language, { timeZone: "UTC" })
        .format(new Date(`${entry.historical_on}T00:00:00Z`)));
    }
    try {
      await downloadReceiptPdf(title, {
        business, meta: details,
        rows: [
          ...groups.flatMap(({ label, lines, subtotal }) => [
            ...(label ? [{ label, value: subtotal }] : []),
            ...lines.map((item) => ({
              label: item.name, detail: `${item.quantity} × ${formatCFA(item.unitPrice)}`, value: formatCFA(item.subtotal),
            })),
          ]),
          ...amounts,
        ],
        total: { label: t("restaurantCreditHistory.outstandingAmount"), value: balance },
      }, `itudoo-divida-${entry.id.slice(0, 8)}.pdf`);
    } catch {
      toast.error(t("cashierQueue.pdfFailed"));
    }
  }

  return <details className="rounded-lg border px-3 py-2">
    <summary className="cursor-pointer font-medium">
      {t(groupedItems.has(null) && groupedItems.size === 1 ? "restaurantCreditHistory.items" : "restaurantCreditHistory.orders")}
    </summary>
    <div className="mt-2 space-y-2">
      {groups.map(({ number, label, lines, subtotal }) => <div key={number ?? "unassigned"}>
        {label && <div className="flex justify-between gap-2 rounded-md bg-muted px-2 py-1.5 text-sm font-semibold">
          <span>{label}</span><span className="shrink-0">{subtotal}</span>
        </div>}
        <ul className="divide-y text-sm">
          {lines.map((item, index) => <li key={index} className="flex justify-between gap-2 py-2">
            <span className="min-w-0 break-words">{item.name} · {item.quantity} × {formatCFA(item.unitPrice)}</span>
            <strong className="shrink-0">{formatCFA(item.subtotal)}</strong>
          </li>)}
        </ul>
      </div>)}
    </div>
    <dl className="space-y-1 border-t py-2 text-sm">
      {amounts.map((row) => <div key={row.label} className="flex justify-between gap-2"><dt>{row.label}</dt><dd>{row.value}</dd></div>)}
      <div className="flex justify-between gap-2 font-semibold">
        <dt>{t("restaurantCreditHistory.outstandingAmount")}</dt><dd>{balance}</dd>
      </div>
    </dl>
    <Button size="sm" variant="outline" className="gap-2" onClick={() => void download()}>
      <Download aria-hidden className="h-4 w-4" />{t("restaurantCreditHistory.downloadProof")}
    </Button>
  </details>;
}

export function RestaurantCredit({ businessId, userId, canRecordHistorical = false }: {
  businessId: string; userId: string; canRecordHistorical?: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [payment, setPayment] = useState<{ id: string; amount: string } | null>(null);
  const [method, setMethod] = useState("cash");
  const request = useRef<{ key: string; id: string }>();
  const credit = useQuery({
    queryKey: ["restaurant-customer-credit", businessId, userId],
    queryFn: async () => {
      const { data, error } = await supabase.from("restaurant_customer_credit").select("*")
        .eq("business_id", businessId).order("recorded_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const creditIds = credit.data?.filter((entry) => !entry.is_historical).map((entry) => entry.id) ?? [];
  const orderNumbers = useQuery({
    queryKey: ["restaurant-credit-order-numbers", businessId, userId, creditIds],
    enabled: creditIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_credit_order_numbers", {
        p_business_id: businessId, p_credit_ids: creditIds,
      });
      if (error) throw error;
      return new Map(data.map((entry) => [entry.credit_id, entry.order_numbers]));
    },
  });
  const payments = useQuery({
    queryKey: ["restaurant-customer-credit-payments", businessId, payment?.id, userId],
    enabled: !!payment,
    queryFn: async () => {
      const { data, error } = await supabase.from("restaurant_customer_credit_payments").select("id,amount,method,recorded_at")
        .eq("business_id", businessId).eq("credit_id", payment!.id).order("recorded_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const pay = useMutation({
    mutationFn: async (input: NonNullable<typeof payment>) => {
      const args = { p_credit_id: input.id, p_amount: Number(input.amount), p_method: method };
      const key = JSON.stringify(args);
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
      const { error } = await supabase.rpc("pay_restaurant_customer_credit", { p_id: request.current.id, ...args });
      if (error) throw error;
    },
    onSuccess: () => {
      request.current = undefined;
      setPayment((current) => current && { ...current, amount: "" });
      for (const key of ["restaurant-customer-credit", "restaurant-credit-customer-picker", "restaurant-customer-credit-payments", "restaurant-cashier", "business-orders", "restaurant-pos-sales", "restaurant-operations-finance"]) {
        void qc.invalidateQueries({ queryKey: [key, businessId] });
      }
      toast.success(t("restaurantOps.saved"));
    },
    onError: (e) => toast.error(e.message),
  });
  const rows = credit.data?.filter((entry) => searchKey(`${entry.customer_name} ${entry.customer_phone ?? ""} ${entry.historical_note ?? ""}`).includes(searchKey(search))) ?? [];
  const customers = new Map<string, typeof rows>();
  for (const entry of rows) {
    const group = creditPhone(entry.customer_phone) || entry.id;
    const customer = customers.get(group);
    if (customer) customer.push(entry);
    else customers.set(group, [entry]);
  }
  const outstanding = rows.reduce((total, entry) => total + entry.total - entry.paid_amount, 0);
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-2xl font-semibold">{t("restaurantOps.credit")}</h2>
      {canRecordHistorical && <HistoricalCreditAction businessId={businessId} onRecorded={() => setSearch("")} />}
    </div>
    <Input type="search" aria-label={t("restaurantOps.searchCustomer")} placeholder={t("restaurantOps.searchCustomer")}
      value={search} onChange={(e) => setSearch(e.target.value)} />
    {(credit.isError || orderNumbers.isError) && <p role="alert">{t("cashier.loadFailed")}</p>}
    {credit.isPending && <p role="status">{t("admin.loading")}</p>}
    {credit.isSuccess && rows.length === 0 && <p className="text-muted-foreground">{t("restaurantOps.empty")}</p>}
    {!!rows.length && <p className="rounded-lg bg-muted px-3 py-2 text-sm">
      {t("restaurantCompact.receivable")} · <strong>{formatCFA(outstanding)}</strong>
    </p>}
    {[...customers].map(([key, entries]) => (
      <details key={key} className="rounded-lg border bg-card p-3">
        <summary className="cursor-pointer font-semibold">
          {entries[0].customer_name} · {formatCFA(entries.reduce((total, entry) => total + entry.total - entry.paid_amount, 0))}
        </summary>
        {entries[0].customer_phone && <p className="my-2 text-sm text-muted-foreground">{entries[0].customer_phone}</p>}
        <div className="mt-2 space-y-2">
    {entries.map((entry) => {
      const numbers = orderNumbers.data?.get(entry.id) ?? [];
      const balance = entry.total - entry.paid_amount;
      return <article key={entry.id} className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-semibold">
              {entry.is_historical ? t("restaurantCreditHistory.label") : numbers.map((number) => `#${number}`).join(" · ") || formatCFA(entry.total)}
            </p>
            <p className="text-sm text-muted-foreground">
              {entry.historical_on
                ? new Date(`${entry.historical_on}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: "UTC" })
                : new Date(entry.recorded_at).toLocaleDateString(undefined, { timeZone: "Africa/Bissau" })}
              {entry.is_historical && ` · ${formatCFA(entry.total)}`}
            </p>
            {entry.historical_note && <p className="break-words text-sm">{entry.historical_note}</p>}
          </div>
          <div className="text-right">
            <p className="text-sm">{t("restaurantOps.balance")} · <strong>{formatCFA(balance)}</strong></p>
            {entry.due_on && <p className="text-xs text-muted-foreground">{t("restaurantOps.dueDate")} · {entry.due_on}</p>}
          </div>
        </div>
        {entry.is_historical && <HistoricalCreditItems entry={entry} />}
        <Button size="sm" variant="outline" onClick={() => setPayment(payment?.id === entry.id ? null : { id: entry.id, amount: String(balance) })}>
          {t(balance > 0 ? "restaurantOps.recordPayment" : "restaurantOps.paymentHistory")}
        </Button>
        {payment?.id === entry.id && <>
          {balance > 0 && <form className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => {
            e.preventDefault();
            if (!pay.isPending) pay.mutate(payment);
          }}>
            <label className="text-sm">{t("restaurantOps.amount")}<Input type="number" min="1" max={balance} required
              value={payment.amount} onChange={(e) => setPayment({ ...payment, amount: e.target.value })} /></label>
            <label className="text-sm">{t("cashier.method")}
              <select className="block h-10 w-full rounded-md border bg-background px-2" value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="cash">{t("cashier.cash")}</option><option value="orange_money">{t("cashier.orange_money")}</option>
              </select>
            </label>
            <Button disabled={pay.isPending}>{t("common.confirm")}</Button>
          </form>}
          {payments.isError && <p role="alert">{t("cashier.loadFailed")}</p>}
          <ul className="divide-y text-sm">
            {payments.data?.map((item) => <li key={item.id} className="flex flex-wrap justify-between gap-2 py-2">
              <span>{new Date(item.recorded_at).toLocaleString("pt", { timeZone: "Africa/Bissau" })} · {t(`cashier.${item.method}`)}</span>
              <strong>{formatCFA(item.amount)}</strong>
            </li>)}
          </ul>
        </>}
      </article>;
    })}
        </div>
      </details>
    ))}
  </section>;
}
