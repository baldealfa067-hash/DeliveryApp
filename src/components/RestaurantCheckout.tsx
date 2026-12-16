import type { PrintRow } from "@/lib/restaurantPrint";
import { RestaurantCreditAction } from "@/components/RestaurantCredit";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OrderPrintActions } from "@/components/OrderPrintActions";
import type { Order } from "@/hooks/useOrders";
import { supabase } from "@/integrations/supabase/client";
import { isOpenRestaurantOrder, openRestaurantAccountMembers, openTableAccounts } from "@/lib/restaurantTableAccounts";
import { formatCFA } from "@/lib/format";

type PaymentMethod = "cash" | "orange_money";
type PaidReceipt = {
  orders: { number: number; items: Order["items"] }[];
  total: number;
  received: number;
  table_number: number | null;
  method: PaymentMethod;
  cashier_name: string | null;
  recorded_at: string;
  void_amount?: number;
  void_count?: number;
};

export const usesRestaurantCheckout = (order: Order) => order.source === "manual"
  && ["comer_no_local", "para_levar"].includes(order.consumption_option);

export function RestaurantCheckout({ order, orders, onOpenOrder, focusPayment, onCreditRecorded, userId }: {
  order: Order;
  userId?: string;
  orders: Order[];
  focusPayment?: boolean;
  onCreditRecorded?: () => void;
  onOpenOrder: (order: Order) => void;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [showPayment, setShowPayment] = useState(!!focusPayment);
  const [received, setReceived] = useState("");
  const [destination, setDestination] = useState("");
  const open = isOpenRestaurantOrder(order) && order.payment_status === "pendente";
  const hasTable = order.consumption_option === "comer_no_local" && !!order.table_number;
  const receipt = useQuery({
    queryKey: ["restaurant-checkout-receipt", order.id],
    enabled: ["concluido", "cancelado"].includes(order.status),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_checkout_receipt", { p_order_id: order.id });
      if (error) throw error;
      return data as PaidReceipt | null;
    },
  });
  const members = openRestaurantAccountMembers(order, orders);
  const accounts = hasTable && open ? openTableAccounts(orders, order.table_number!, order) : [];
  const accountChange = useMutation({
    mutationFn: async (accountOrderId?: string) => {
      const { error } = await supabase.rpc("assign_restaurant_table_account", {
        p_order_id: order.id, ...(accountOrderId ? { p_account_order_id: accountOrderId } : {}),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setReceived("");
      setDestination("");
      await qc.invalidateQueries({ queryKey: ["business-orders", order.business_id] });
      toast.success(t("tableAccount.changed"));
    },
    onError: (error) => {
      void qc.invalidateQueries({ queryKey: ["business-orders", order.business_id] });
      toast.error(error.message);
    },
  });
  const total = members.reduce((sum, member) => sum + member.total, 0);
  const receivedAmount = method === "cash" ? Number(received) : total;
  const validAmount = (method === "orange_money" || received !== "") && Number.isInteger(receivedAmount)
    && receivedAmount >= total && receivedAmount <= 999999999;
  const needsTable = order.consumption_option === "comer_no_local" && !hasTable;
  const canReceive = members.length > 0;
  const payment = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("confirm_restaurant_checkout", {
        p_order_id: order.id,
        p_order_ids: members.map((member) => member.id),
        p_expected_total: total,
        p_method: method,
        p_received: receivedAmount,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["business-orders", order.business_id] }),
        qc.invalidateQueries({ queryKey: ["restaurant-cashier", order.business_id] }),
        qc.invalidateQueries({ queryKey: ["restaurant-pos-sales", order.business_id] }),
        qc.invalidateQueries({ queryKey: ["restaurant-tables", order.business_id] }),
        qc.invalidateQueries({ queryKey: ["restaurant-cashier-queue", order.business_id] }),
        qc.invalidateQueries({ queryKey: ["restaurant-cashier-history", order.business_id] }),
        qc.invalidateQueries({ queryKey: ["business-sales-stats", order.business_id] }),
        qc.invalidateQueries({ queryKey: ["business-daily-sales", order.business_id] }),
      ]);
      toast.success(t("cashier.confirmed"));
    },
    onError: (error) => {
      void qc.invalidateQueries({ queryKey: ["business-orders", order.business_id] });
      toast.error(error.message);
    },
  });

  if (receipt.data) {
    const paid = receipt.data;
    const details: PrintRow[] = [
      { label: t("cashier.method"), value: t(`cashier.${paid.method}`) },
      ...(paid.void_count ? [
        { label: t("orderVoid.receiptAdjustment", { amount: formatCFA(paid.void_amount ?? 0) }) },
      ] : []),
      { label: t("cashier.received"), value: formatCFA(paid.received) },
      ...(paid.method === "cash" ? [{ label: t("cashier.change"), value: formatCFA(paid.received - paid.total) }] : []),
    ];
    return (
      <section className="space-y-2 rounded-lg border p-3 text-sm">
        <h3 className="font-semibold">{t(paid.void_count ? "orderVoid.adjustedReceipt" : "cashier.confirmed")} · {formatCFA(paid.total - (paid.void_amount ?? 0))}</h3>
        {details.map((detail) => <p key={detail.label}>{detail.label}{detail.value && ` · ${detail.value}`}</p>)}
        <p className="text-muted-foreground">
          {paid.cashier_name && `${paid.cashier_name} · `}{new Date(paid.recorded_at).toLocaleString(i18n.language)}
        </p>
        <OrderPrintActions receiptOnly receiptDetails={details} receiptTotal={paid.total - (paid.void_amount ?? 0)} receiptOrderNumbers={paid.orders.map((row) => row.number)}
          order={{ ...order, table_number: paid.table_number, total: paid.total, created_at: paid.recorded_at,
            items: paid.orders.flatMap((row) => row.items), payment_status: "validado" }} />
      </section>
    );
  }
  if (!open) {
    if (receipt.isError) return <p role="alert">{t("cashier.loadFailed")}</p>;
    if (order.status === "concluido" && !receipt.isPending) return <OrderPrintActions receiptOnly order={order} />;
    return null;
  }

  return (
    <section className="space-y-3 rounded-lg border p-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold">{hasTable ? t("manualOrder.table", { number: order.table_number }) : t("cashier.bill")}</h3>
        <strong>{t("restaurantCompact.accountTotal")} · {formatCFA(total)}</strong>
      </div>
      <div className="flex flex-wrap gap-2">
        {members.map((member) => (
          <Button key={member.id} type="button" variant="outline" size="sm"
            aria-current={member.id === order.id || undefined} onClick={() => onOpenOrder(member)}>
            #{member.order_number}
          </Button>
        ))}
      </div>
      {hasTable && (accounts.length > 0 || members.length > 1) && (
        <details className="space-y-2">
          <summary className="cursor-pointer font-medium">{t("tableAccount.manage")}</summary>
          <label className="block space-y-1">
            <span>{t("tableAccount.moveThisOrder")}</span>
            <select className="w-full rounded-lg border bg-background px-2 py-2" value={destination}
              disabled={accountChange.isPending || payment.isPending} onChange={(event) => setDestination(event.target.value)}>
              <option value="">{t("tableAccount.label")}</option>
              {members.length > 1 && <option value="new">{t("tableAccount.new")}</option>}
              {accounts.map((account) => <option key={account.id} value={account.id}>
                {t("tableAccount.order", { number: account.order_number })} · {account.customer_name}
              </option>)}
            </select>
          </label>
          <Button type="button" variant="outline" size="sm"
            disabled={accountChange.isPending || payment.isPending || !(destination === "new" ? members.length > 1 : accounts.some((account) => account.id === destination))}
            onClick={() => accountChange.mutate(destination === "new" ? undefined : destination)}>
            {t("tableAccount.save")}
          </Button>
        </details>
      )}
      {!needsTable && <OrderPrintActions receiptOnly receiptOrderNumbers={members.map((member) => member.order_number)}
        order={{ ...order, items: members.flatMap((member) => member.items), total }} />}
      {!needsTable && canReceive && !showPayment && <Button type="button" size="sm" className="ml-2" onClick={() => setShowPayment(true)}>{t("restaurantCompact.charge")}</Button>}
      {!needsTable && canReceive && order.total>0 && order.payment_method!=="online" && !order.payment_proof_url && (
        <RestaurantCreditAction businessId={order.business_id} userId={userId} orderIds={[order.id]}
          settlement={order} total={order.total} initialName={order.customer_phone ? order.customer_name : ""}
          initialPhone={order.customer_phone} onRecorded={onCreditRecorded} disabled={payment.isPending || accountChange.isPending} />
      )}
      {needsTable ? <p>{t("cashier.assignTable")}</p> : !canReceive || !showPayment ? null : (
        <div className="space-y-2 border-t pt-3">
          <fieldset className="flex gap-4">
            <legend className="mb-1 font-medium">{t("cashier.method")}</legend>
            {(["cash", "orange_money"] as const).map((value) => (
              <label key={value} className="flex items-center gap-1.5">
                <input type="radio" name={`method-${order.id}`} checked={method === value} disabled={payment.isPending}
                  onChange={() => setMethod(value)} />
                {t(`cashier.${value}`)}
              </label>
            ))}
          </fieldset>
          <label className="block space-y-1">
            <span>{t("cashier.received")}</span>
            <Input autoFocus={showPayment} inputMode="numeric" maxLength={9} value={method === "cash" ? received : String(total)}
              disabled={method === "orange_money" || payment.isPending}
              onChange={(event) => setReceived(event.target.value.replace(/\D/g, ""))} />
          </label>
          {method === "cash" && validAmount && <p>{t("cashier.change")} · <strong>{formatCFA(receivedAmount - total)}</strong></p>}
          <Button type="button" className="w-full" disabled={!validAmount || payment.isPending || accountChange.isPending}
            onClick={() => payment.mutate()}>{t("cashier.confirm")}</Button>
          {members.length>1 && <RestaurantCreditAction businessId={order.business_id} userId={userId} orderIds={members.map((member) => member.id)}
            total={total} initialName={order.customer_phone ? order.customer_name : ""}
            initialPhone={order.customer_phone} onRecorded={onCreditRecorded} disabled={payment.isPending || accountChange.isPending} />}
        </div>
      )}
    </section>
  );
}
