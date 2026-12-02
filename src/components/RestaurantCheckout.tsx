import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OrderPrintActions } from "@/components/OrderPrintActions";
import type { Order } from "@/hooks/useOrders";
import { supabase } from "@/integrations/supabase/client";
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
};

export const usesRestaurantCheckout = (order: Order) => order.source === "manual"
  && ["comer_no_local", "para_levar"].includes(order.consumption_option);

const isOpen = (order: Order) =>
  ["novo", "confirmado", "em_preparacao", "na_cozinha", "pronto"].includes(order.status);

export function RestaurantCheckout({ order, orders, onOpenOrder }: {
  order: Order;
  orders: Order[];
  onOpenOrder: (order: Order) => void;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [received, setReceived] = useState("");
  const open = isOpen(order);
  const hasTable = order.consumption_option === "comer_no_local" && !!order.table_number;
  const receipt = useQuery({
    queryKey: ["restaurant-checkout-receipt", order.id],
    enabled: order.status === "concluido",
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_checkout_receipt", { p_order_id: order.id });
      if (error) throw error;
      return data as PaidReceipt | null;
    },
  });
  const members = open ? orders.filter((candidate) => isOpen(candidate) && usesRestaurantCheckout(candidate) &&
    candidate.business_id === order.business_id && candidate.consumption_option === order.consumption_option && (
      candidate.id === order.id
      || (hasTable && candidate.table_number === order.table_number)
      || (order.consumption_option === "para_levar" && !!order.restaurant_group_id
        && candidate.restaurant_group_id === order.restaurant_group_id)
    )) : [];
  const total = members.reduce((sum, member) => sum + member.total, 0);
  const receivedAmount = method === "cash" ? Number(received) : total;
  const validAmount = (method === "orange_money" || received !== "") && Number.isInteger(receivedAmount)
    && receivedAmount >= total && receivedAmount <= 999999999;
  const needsTable = order.consumption_option === "comer_no_local" && !hasTable;
  const ready = members.length > 0 && members.every((member) => member.status === "pronto");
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
    const details = [
      t(`cashier.${paid.method}`),
      `${t("cashier.received")} · ${formatCFA(paid.received)}`,
      ...(paid.method === "cash" ? [`${t("cashier.change")} · ${formatCFA(paid.received - paid.total)}`] : []),
    ];
    return (
      <section className="space-y-2 rounded-lg border p-3 text-sm">
        <h3 className="font-semibold">{t("cashier.confirmed")} · {formatCFA(paid.total)}</h3>
        {details.map((detail) => <p key={detail}>{detail}</p>)}
        <p className="text-muted-foreground">
          {paid.cashier_name && `${paid.cashier_name} · `}{new Date(paid.recorded_at).toLocaleString(i18n.language)}
        </p>
        <OrderPrintActions receiptOnly receiptDetails={details} receiptOrderNumbers={paid.orders.map((row) => row.number)}
          order={{ ...order, table_number: paid.table_number, total: paid.total,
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
        <strong>{formatCFA(total)}</strong>
      </div>
      <div className="flex flex-wrap gap-2">
        {members.map((member) => (
          <Button key={member.id} type="button" variant="outline" size="sm"
            aria-current={member.id === order.id || undefined} onClick={() => onOpenOrder(member)}>
            #{member.order_number}
          </Button>
        ))}
      </div>
      {!needsTable && <OrderPrintActions receiptOnly receiptOrderNumbers={members.map((member) => member.order_number)}
        order={{ ...order, items: members.flatMap((member) => member.items), total }} />}
      {needsTable ? <p>{t("cashier.assignTable")}</p> : !ready ? <p>{t("cashier.readyHint")}</p> : (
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
            <Input inputMode="numeric" maxLength={9} value={method === "cash" ? received : String(total)}
              disabled={method === "orange_money" || payment.isPending}
              onChange={(event) => setReceived(event.target.value.replace(/\D/g, ""))} />
          </label>
          {method === "cash" && validAmount && <p>{t("cashier.change")} · <strong>{formatCFA(receivedAmount - total)}</strong></p>}
          <Button type="button" className="w-full" disabled={!validAmount || payment.isPending}
            onClick={() => payment.mutate()}>{t("cashier.confirm")}</Button>
        </div>
      )}
    </section>
  );
}
