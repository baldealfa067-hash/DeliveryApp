import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { formatCFA } from "@/lib/format";
import { searchKey } from "@/lib/searchKey";

export function RestaurantCreditAction({ businessId, orderIds, total, initialName, initialPhone, disabled, onRecorded }: {
  businessId: string; orderIds: string[]; total: number; initialName?: string | null; initialPhone?: string | null; disabled?: boolean; onRecorded?: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [due, setDue] = useState("");
  const request = useRef<{ key: string; id: string }>();
  const validPhone = /^[+]?[0-9]{7,15}$/.test(phone.trim().replace(/[\s()-]/g, ""));
  const save = useMutation({
    mutationFn: async () => {
      const args = {
        p_business_id: businessId, p_order_ids: orderIds, p_total: total,
        p_name: name.trim(), p_phone: phone.trim(), ...(due ? { p_due: due } : {}),
      };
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
      for (const key of ["restaurant-customer-credit", "business-orders", "restaurant-cashier-queue", "restaurant-tables", "restaurant-pos-sales", "business-sales-stats", "business-daily-sales"]) {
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
    if (value) { setName(initialName ?? ""); setPhone(initialPhone ?? ""); setDue(""); }
    setOpen(value);
  }}>
    <DialogTrigger asChild><Button type="button" variant="outline" disabled={disabled}>{t("restaurantOps.recordCredit")}</Button></DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t("restaurantOps.recordCredit")}</DialogTitle>
        <DialogDescription>{formatCFA(total)}</DialogDescription>
      </DialogHeader>
      <form className="space-y-3" onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && validPhone && !save.isPending) save.mutate();
      }}>
        <label className="block space-y-1 text-sm">{t("restaurantOps.customer")}
          <Input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block space-y-1 text-sm">{t("auth.phone")}
          <Input required type="tel" maxLength={40} value={phone} onChange={(e) => setPhone(e.target.value)} />
        </label>
        <label className="block space-y-1 text-sm">{t("restaurantOps.dueDate")}
          <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <Button className="w-full" disabled={!name.trim() || !validPhone || save.isPending}>{t("common.confirm")}</Button>
      </form>
    </DialogContent>
  </Dialog>;
}

export function RestaurantCredit({ businessId, userId }: { businessId: string; userId: string }) {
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
  const creditIds = credit.data?.map((entry) => entry.id) ?? [];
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
      for (const key of ["restaurant-customer-credit", "restaurant-customer-credit-payments", "restaurant-cashier", "business-orders", "restaurant-pos-sales"]) {
        void qc.invalidateQueries({ queryKey: [key, businessId] });
      }
      toast.success(t("restaurantOps.saved"));
    },
    onError: (e) => toast.error(e.message),
  });
  const rows = credit.data?.filter((entry) => searchKey(`${entry.customer_name} ${entry.customer_phone}`).includes(searchKey(search))) ?? [];
  const customers = new Map<string, typeof rows>();
  for (const entry of rows) {
    const customer = customers.get(entry.customer_phone);
    if (customer) customer.push(entry);
    else customers.set(entry.customer_phone, [entry]);
  }
  const outstanding = rows.reduce((total, entry) => total + entry.total - entry.paid_amount, 0);
  return <section className="space-y-4">
    <h2 className="text-2xl font-semibold">{t("restaurantOps.credit")}</h2>
    <Input type="search" aria-label={t("restaurantOps.searchCustomer")} placeholder={t("restaurantOps.searchCustomer")}
      value={search} onChange={(e) => setSearch(e.target.value)} />
    {(credit.isError || orderNumbers.isError) && <p role="alert">{t("cashier.loadFailed")}</p>}
    {credit.isPending && <p role="status">{t("admin.loading")}</p>}
    {credit.isSuccess && rows.length === 0 && <p className="text-muted-foreground">{t("restaurantOps.empty")}</p>}
    {!!rows.length && <p className="rounded-lg bg-muted px-3 py-2 text-sm">
      {t("restaurantCompact.receivable")} · <strong>{formatCFA(outstanding)}</strong>
    </p>}
    {[...customers].map(([phone, entries]) => (
      <details key={phone} className="rounded-lg border bg-card p-3">
        <summary className="cursor-pointer font-semibold">
          {entries[0].customer_name} · {formatCFA(entries.reduce((total, entry) => total + entry.total - entry.paid_amount, 0))}
        </summary>
        <p className="my-2 text-sm text-muted-foreground">{phone}</p>
        <div className="space-y-2">
    {entries.map((entry) => {
      const numbers = orderNumbers.data?.get(entry.id) ?? [];
      const balance = entry.total - entry.paid_amount;
      return <article key={entry.id} className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><p className="font-semibold">{numbers.map((number) => `#${number}`).join(" · ") || formatCFA(entry.total)}</p><p className="text-sm text-muted-foreground">{new Date(entry.recorded_at).toLocaleDateString(undefined, { timeZone: "Africa/Bissau" })}</p></div>
          <div className="text-right">
            <p className="text-sm">{t("restaurantOps.balance")} · <strong>{formatCFA(balance)}</strong></p>
            {entry.due_on && <p className="text-xs text-muted-foreground">{t("restaurantOps.dueDate")} · {entry.due_on}</p>}
          </div>
        </div>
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
