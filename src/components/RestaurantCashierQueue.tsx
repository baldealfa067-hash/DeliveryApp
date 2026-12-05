import { isFullRestaurantOffer } from "@/lib/restaurantTableAccounts";
import { RestaurantCreditAction } from "@/components/RestaurantCredit";
import { CancelReadyOrder } from "@/components/CancelReadyOrder";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { printTicket } from "@/components/OrderPrintActions";
import type { Order } from "@/hooks/useOrders";
import { supabase } from "@/integrations/supabase/client";
import { formatCFA } from "@/lib/format";

type QueueOrder = Pick<Order, "id" | "order_number" | "restaurant_group_id" | "table_number" |
  "consumption_option" | "created_at" | "customer_name" | "items" | "total"> & { employee: string | null };
type Receipt = {
  order_id: string;
  receipt_number: number | null;
  recorded_at: string;
  cashier_name: string | null;
  table_number: number | null;
  method: "cash" | "orange_money";
  total: number;
  received: number;
  payment_reference: string | null;
  void_amount?: number;
  void_count?: number;
  orders: { number: number; items: QueueOrder["items"] }[];
};
type Group = { id: string; orders: QueueOrder[] };

const sum = (orders: QueueOrder[]) => orders.reduce((total, order) => total + order.total, 0);

function byAccount(orders: QueueOrder[]) {
  const accounts = new Map<string, Group>();
  for (const order of orders) {
    const group = order.restaurant_group_id ?? order.id;
    const key = `${order.consumption_option}:${order.table_number ?? ""}:${group}`;
    const account = accounts.get(key) ?? { id: key, orders: [] };
    account.orders.push(order);
    accounts.set(key, account);
  }
  return [...accounts.values()];
}

function itemLines(items: QueueOrder["items"], complimentary: string) {
  return items.map((item) => `${item.qty} × ${item.name}${item.complimentary ? ` · ${complimentary}` : ""} · ${formatCFA(item.qty * item.price)}`);
}

function print(title: string, lines: string[], error: string) {
  try {
    printTicket(title, lines);
  } catch {
    toast.error(error);
  }
}

export function RestaurantCashierQueue({ businessId, businessName, userId, canCancel = false, onDelivery }: {
  businessId: string; businessName: string; userId: string; canCancel?: boolean; onDelivery: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [billing, setBilling] = useState<QueueOrder[] | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const query = useQuery({
    queryKey: ["restaurant-cashier-queue", businessId, userId],
    refetchInterval: 10000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_cashier_queue", { p_business_id: businessId });
      if (error) throw error;
      return (data as QueueOrder[]).filter((order) => !isFullRestaurantOffer(order));
    },
  });
  const salon = (query.data ?? []).filter((order) => order.consumption_option === "comer_no_local");
  const tables = [...new Set(salon.map((order) => order.table_number ?? null))].sort((a, b) => (a ?? 0) - (b ?? 0));
  const sections = [
    ...tables.map((table) => ({
      key: `table-${table}`,
      label: table ? t("manualOrder.table", { number: table }) : t("cashierQueue.noTable"),
      accounts: byAccount(salon.filter((order) => (order.table_number ?? null) === table)),
    })),
    {
      key: "takeaway", label: t("manualOrder.modeTakeaway"),
      accounts: byAccount((query.data ?? []).filter((order) => order.consumption_option === "para_levar")),
    },
  ];
  return (
    <div className="space-y-4">
      {query.isPending && <p role="status">{t("admin.loading")}</p>}
      {query.isError && <Button variant="outline" onClick={() => void query.refetch()}>{t("cashier.loadFailed")}</Button>}
      {query.isSuccess && query.data.length === 0 && <p className="rounded-lg border p-4 text-sm">{t("cashierQueue.empty")}</p>}
      {query.isSuccess && query.data.length > 0 && <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border bg-card p-4">
        <h2 className="font-semibold">{t("cashierQueue.tab")}</h2>
        <strong className="text-xl text-primary">{formatCFA(sum(query.data))}</strong>
      </div>}
      {sections.filter((section) => section.accounts.length > 0).map((section) => (
        <section key={section.key} className="overflow-hidden rounded-xl border bg-card">
          <h2 className="bg-muted/50 px-4 py-2 font-semibold">{section.label}</h2>
          <div className="divide-y">
            {section.accounts.map(({ id, orders }) => (
              <article key={id} className="space-y-2 p-3 text-sm sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold">{t("cashierQueue.bill", { number: orders[0].order_number, count: orders.length })}</p>
                    <p className="text-xs text-muted-foreground">{orders[0].customer_name}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="pr-1 tabular-nums">{formatCFA(sum(orders))}</strong>
                    <Button type="button" size="sm" variant="outline" onClick={() => print(t("cashierQueue.preview"), [
                      businessName, section.label,
                      ...orders.flatMap((order) => [`#${order.order_number}`, ...itemLines(order.items, t("orderPrint.complimentary"))]),
                      `${t("orderPrint.amountDue")} · ${formatCFA(sum(orders))}`,
                    ], t("orderPrint.failed"))}>{t("cashierQueue.preview")}</Button>
                    <RestaurantCreditAction businessId={businessId} orderIds={orders.map((order) => order.id)} total={sum(orders)} />
                    <Button type="button" size="sm" onClick={() => setBilling(orders)}>
                      {t(sum(orders) ? "cashierQueue.charge" : "cashierQueue.closeComplimentary")}
                    </Button>
                  </div>
                </div>
                <details className="rounded-md bg-muted/40 px-3 py-2">
                  <summary className="cursor-pointer font-medium">{t("restaurantTables.details")}</summary>
                  <ul className="mt-1 divide-y">
                    {orders.map((order) => (
                      <li key={order.id} className="space-y-1 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <strong>#{order.order_number} · {order.customer_name}</strong>
                          <span>{formatCFA(order.total)}</span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {new Date(order.created_at).toLocaleTimeString(i18n.language === "kri" ? "pt" : i18n.language, {
                            hour: "2-digit", minute: "2-digit", timeZone: "Africa/Bissau",
                          })}
                        </p>
                        {itemLines(order.items, t("orderPrint.complimentary")).map((line, index) => <p key={index}>{line}</p>)}
                        {canCancel && <CancelReadyOrder orderId={order.id} orderNumber={order.order_number} ownerCancellation />}
                      </li>
                    ))}
                  </ul>
                </details>
              </article>
            ))}
          </div>
        </section>
      ))}
      <Button variant="outline" type="button" onClick={onDelivery}>{t("cashierQueue.delivery")}</Button>
      {billing && <ChargeDialog businessId={businessId} orders={billing} onClose={() => setBilling(null)} onPaid={(paid) => {
        setBilling(null);
        setReceipt(paid);
      }} />}
      {receipt && <ReceiptDialog businessName={businessName} receipt={receipt} onClose={() => setReceipt(null)} />}
    </div>
  );
}

function ChargeDialog({ businessId, orders, onClose, onPaid }: {
  businessId: string; orders: QueueOrder[]; onClose: () => void; onPaid: (receipt: Receipt) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [selected, setSelected] = useState(orders.map((order) => order.id));
  const [partial, setPartial] = useState(false);
  const [cash, setCash] = useState("");
  const [reference, setReference] = useState("");
  const [method, setMethod] = useState<Receipt["method"]>("cash");
  const request = useRef<{ fingerprint: string; id: string }>();
  const chosen = orders.filter((order) => selected.includes(order.id));
  const total = sum(chosen);
  const entered = total > 0 && method === "cash" ? Number(cash) : total;
  const valid = chosen.length > 0 && (total === 0 || method !== "cash" || cash !== "") && entered >= total && entered <= 999999999;
  const save = useMutation({
    networkMode: "always",
    mutationFn: async () => {
      const args = {
        p_business_id: businessId, p_order_ids: chosen.map((order) => order.id), p_expected_total: total,
        p_method: total === 0 ? "cash" : method, p_received: entered,
        ...(total > 0 && method === "orange_money" && reference.trim() ? { p_reference: reference.trim() } : {}),
      };
      const fingerprint = JSON.stringify(args);
      if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, id: crypto.randomUUID() };
      const { data, error } = await supabase.rpc("charge_restaurant_cashier_orders", {
        ...args, p_request_id: request.current.id,
      });
      if (error) throw error;
      return data as Receipt;
    },
    onSuccess: (receipt) => {
      for (const key of ["restaurant-cashier-queue", "restaurant-cashier-history", "restaurant-cashier", "restaurant-tables", "restaurant-pos-sales", "business-orders", "business-sales-stats", "business-daily-sales"]) {
        void qc.invalidateQueries({ queryKey: [key, businessId] });
      }
      onPaid(receipt);
    },
    onError: (error) => {
      if ("code" in error && error.code === "PT409") {
        void qc.invalidateQueries({ queryKey: ["restaurant-cashier-queue", businessId] });
        onClose();
      }
      toast.error(error.message);
    },
  });
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t(total ? "cashierQueue.charge" : "cashierQueue.closeComplimentary")} · {formatCFA(total)}</DialogTitle>
          <DialogDescription>{t("cashierQueue.selectionCount", { count: chosen.length })}</DialogDescription>
        </DialogHeader>
        {orders.length > 1 && !partial && <Button type="button" variant="outline" disabled={save.isPending} onClick={() => setPartial(true)}>{t("cashierQueue.select")}</Button>}
        {partial && <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{t("cashierQueue.select")}</legend>
          {orders.map((order) => (
            <label key={order.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={selected.includes(order.id)} disabled={save.isPending}
                onChange={(event) => setSelected(event.target.checked ? [...selected, order.id] : selected.filter((id) => id !== order.id))} />
              #{order.order_number} · {formatCFA(order.total)}
            </label>
          ))}
        </fieldset>}
        {total > 0 && <>
        <fieldset className="flex gap-4 text-sm">
          <legend className="mb-1 font-medium">{t("cashier.method")}</legend>
          {(["cash", "orange_money"] as const).map((option) => (
            <label key={option} className="flex items-center gap-1.5">
              <input type="radio" name="queue-payment-method" checked={method === option} disabled={save.isPending}
                onChange={() => setMethod(option)} />{t(`cashier.${option}`)}
            </label>
          ))}
        </fieldset>
        {method === "cash" ? (
          <label className="space-y-1 text-sm">
            <span>{t("cashier.received")}</span>
            <Input inputMode="numeric" maxLength={9} value={cash} disabled={save.isPending}
              onChange={(event) => setCash(event.target.value.replace(/\D/g, ""))} />
            {cash !== "" && <p>{entered >= total
              ? `${t("cashier.change")} · ${formatCFA(entered - total)}`
              : t("cashier.short", { amount: formatCFA(total - entered) })}</p>}
          </label>
        ) : (
          <label className="space-y-1 text-sm">
            <span>{t("cashierQueue.reference")}</span>
            <Input maxLength={120} value={reference} disabled={save.isPending} onChange={(event) => setReference(event.target.value)} />
            <p className="text-muted-foreground">{t("cashierQueue.mobileManual")}</p>
          </label>
        )}
        </>}
        <Button type="button" disabled={!valid || save.isPending} onClick={() => save.mutate()}>
          {t(total ? "cashier.confirm" : "cashierQueue.closeComplimentary")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

export function RestaurantCashierHistory({ businessId, businessName, day, userId }: {
  businessId: string; businessName: string; day: string; userId: string;
}) {
  const { t, i18n } = useTranslation();
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const history = useQuery({
    queryKey: ["restaurant-cashier-history", businessId, userId, day],
    enabled: !!day,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_cashier_receipts", { p_business_id: businessId, p_day: day });
      if (error) throw error;
      return data as Receipt[];
    },
  });
  return (
    <section className="space-y-2 border-t pt-3">
      <h3 className="font-semibold">{t("cashierQueue.history")}</h3>
      {history.isError && <Button variant="outline" onClick={() => void history.refetch()}>{t("cashier.loadFailed")}</Button>}
      {history.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("cashierQueue.noReceipts")}</p>}
      {history.data?.map((row) => (
        <div key={row.order_id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm">
          <p>#{row.receipt_number ?? row.orders[0]?.number} · {new Date(row.recorded_at).toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" })}
            {" · "}{t(`cashier.${row.method}`)} · {formatCFA(row.total - (row.void_amount ?? 0))}</p>
          <Button size="sm" variant="outline" onClick={() => setReceipt(row)}>{t("cashierQueue.viewReceipt")}</Button>
        </div>
      ))}
      {receipt && <ReceiptDialog businessName={businessName} receipt={receipt} onClose={() => setReceipt(null)} />}
    </section>
  );
}

function ReceiptDialog({ receipt, businessName, onClose }: { receipt: Receipt; businessName: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [downloading, setDownloading] = useState(false);
  const number = receipt.receipt_number ?? receipt.orders[0]?.number;
  const title = `${t("cashierQueue.receipt")} #${number}`;
  const lines = [
    businessName, new Date(receipt.recorded_at).toLocaleString(i18n.language),
    ...(receipt.cashier_name ? [`${t("cashier.tab")} · ${receipt.cashier_name}`] : []),
    ...(receipt.table_number ? [t("manualOrder.table", { number: receipt.table_number })] : []),
    ...receipt.orders.flatMap((order) => [`#${order.number}`, ...itemLines(order.items, t("orderPrint.complimentary"))]),
    `${t("orderTracking.total")} · ${formatCFA(receipt.total)}`, t(`cashier.${receipt.method}`),
    ...(receipt.void_count ? [
      t("orderVoid.receiptAdjustment", { amount: formatCFA(receipt.void_amount ?? 0) }),
      t("orderVoid.receiptNet", { amount: formatCFA(receipt.total - (receipt.void_amount ?? 0)) }),
    ] : []),
    ...(receipt.payment_reference ? [`${t("cashierQueue.reference")} · ${receipt.payment_reference}`] : []),
    ...(receipt.method === "cash" ? [
      `${t("cashier.received")} · ${formatCFA(receipt.received)}`,
      `${t("cashier.change")} · ${formatCFA(receipt.received - receipt.total)}`,
    ] : []),
  ];
  const download = async () => {
    setDownloading(true);
    try {
      const { jsPDF } = await import("jspdf");
      const document = new jsPDF();
      document.setFontSize(11);
      let y = 16;
      for (const line of [title, "", ...lines]) {
        for (const part of document.splitTextToSize(line.replace(/\u202f/g, " "), 178) as string[]) {
          if (y > 281) { document.addPage(); y = 16; }
          document.text(part, 16, y);
          y += 6;
        }
      }
      document.save(`itudoo-recibo-${number}.pdf`);
    } catch {
      toast.error(t("cashierQueue.pdfFailed"));
    } finally {
      setDownloading(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t(receipt.void_count ? "orderVoid.adjustedReceipt" : "cashier.confirmed")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1 text-sm">{lines.map((line, index) => <p key={index}>{line}</p>)}</div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => print(title, lines, t("orderPrint.failed"))}>{t("cashierQueue.print")}</Button>
          <Button type="button" disabled={downloading} onClick={() => void download()}>{t("cashierQueue.pdf")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
