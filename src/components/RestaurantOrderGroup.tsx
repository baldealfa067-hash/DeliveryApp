import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { OrderPrintActions } from "@/components/OrderPrintActions";
import type { Order } from "@/hooks/useOrders";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { formatCFA } from "@/lib/format";

const isOpen = (order: Order) => ["novo", "confirmado", "em_preparacao", "pronto"].includes(order.status);

export function RestaurantOrderOffers({ order }: { order: Order }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [itemIndex, setItemIndex] = useState("");
  const mark = useMutation({
    mutationFn: async (selection: string) => {
      const { error } = await supabase.rpc("mark_restaurant_order_offer", {
        p_order_id: order.id,
        p_expected_items: order.items as Json,
        p_item_index: selection === "all" ? null : Number(selection),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["business-orders", order.business_id] });
      setItemIndex("");
      toast.success(t("restaurantGroup.offerSaved"));
    },
    onError: (error) => toast.error(error.message),
  });

  if (!isOpen(order) || order.source !== "manual" || order.payment_method === "online"
    || order.payment_status !== "pendente" || order.payment_proof_url
    || order.items.every((item) => item.complimentary)) return null;

  return (
    <section className="space-y-2 rounded-lg border p-3">
      <h3 className="text-sm font-semibold">{t("restaurantGroup.markOffer")}</h3>
      <div className="flex flex-wrap gap-2">
        <select aria-label={t("restaurantGroup.offerTarget")} value={itemIndex}
          className="min-w-0 flex-1 rounded-lg border bg-background px-2 py-2 text-sm"
          onChange={(event) => setItemIndex(event.target.value)}>
          <option value="">{t("restaurantGroup.offerTarget")}</option>
          {order.items.map((item, index) => !item.complimentary && (
            <option key={index} value={index}>{item.qty} × {item.name} · {formatCFA(item.price * item.qty)}</option>
          ))}
          <option value="all">{t("restaurantGroup.wholeOrder")}</option>
        </select>
        <Button type="button" variant="outline" disabled={!itemIndex || mark.isPending}
          onClick={() => mark.mutate(itemIndex)}>{t("restaurantGroup.applyOffer")}</Button>
      </div>
    </section>
  );
}

export function RestaurantOrderGroup({ order, orders, onOpenOrder }: {
  order: Order;
  orders: Order[];
  onOpenOrder: (order: Order) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const groupId = order.restaurant_group_id;
  const main = orders.find((candidate) => candidate.id === groupId) ?? order;
  const members = groupId ? orders.filter((candidate) => candidate.restaurant_group_id === groupId) : [];
  const receiptOrders = members.filter((member) => member.status !== "cancelado");
  const activeMembers = receiptOrders.filter(isOpen);
  const candidates = isOpen(main) ? orders.filter((candidate) => candidate.id !== main.id
    && candidate.source === "manual" && candidate.consumption_option === main.consumption_option
    && !candidate.restaurant_group_id && isOpen(candidate)
    && (!main.table_number || !candidate.table_number || candidate.table_number === main.table_number)) : [];
  const selectedIds = selected.filter((id) => candidates.some((candidate) => candidate.id === id));
  const action = useMutation({
    mutationFn: async (operation: "group" | "confirmado" | "concluido") => {
      const result = operation === "group"
        ? await supabase.rpc("group_restaurant_orders", { p_main_order_id: main.id, p_order_ids: selectedIds })
        : await supabase.rpc("advance_restaurant_order_group", { p_main_order_id: main.id, p_status: operation });
      if (result.error) throw result.error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["business-orders", order.business_id] });
      setSelected([]);
      toast.success(t("restaurantGroup.saved"));
    },
    onError: (error) => toast.error(error.message),
  });
  if (order.source !== "manual" || !["comer_no_local", "para_levar"].includes(order.consumption_option)
    || (!groupId && candidates.length === 0)) return null;

  const total = receiptOrders.reduce((sum, member) => sum + member.total, 0);
  return (
    <section className="space-y-3 rounded-lg border p-3">
      <h3 className="text-sm font-semibold">
        {groupId ? t("restaurantGroup.account", { number: main.order_number }) : t("restaurantGroup.join")}
      </h3>
      {groupId && (
        <div className="space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            {members.map((member) => (
              <Button key={member.id} type="button" size="sm" variant="outline"
                aria-current={member.id === order.id ? "true" : undefined}
                onClick={() => onOpenOrder(member)}>#{member.order_number}</Button>
            ))}
            <strong className="ml-auto">{formatCFA(total)}</strong>
          </div>
          <div className="flex flex-wrap gap-2">
            {activeMembers.some((member) => member.status === "novo") && (
              <Button type="button" variant="outline" disabled={action.isPending} onClick={() => action.mutate("confirmado")}>
                {t("restaurantGroup.confirm")}
              </Button>
            )}
            {activeMembers.length > 0 && (
              <Button type="button" disabled={action.isPending || activeMembers.some((member) => member.status !== "pronto")}
                onClick={() => action.mutate("concluido")}>{t("restaurantGroup.finish")}</Button>
            )}
          </div>
          {activeMembers.some((member) => member.status !== "pronto") && <p className="text-xs text-muted-foreground">{t("restaurantGroup.finishHint")}</p>}
          {receiptOrders.length > 0 && (
            <OrderPrintActions receiptOnly receiptOrderNumbers={receiptOrders.map((member) => member.order_number)} order={{
              ...main,
              table_number: receiptOrders.every((member) => member.table_number === main.table_number) ? main.table_number : null,
              items: receiptOrders.flatMap((member) => member.items),
              total,
              payment_status: receiptOrders.every((member) => member.payment_status === "validado") ? "validado" : "pendente",
            }} />
          )}
        </div>
      )}
      {candidates.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">{t("restaurantGroup.selectOrders")}</summary>
          <div className="my-2 max-h-40 space-y-1 overflow-y-auto">
            {candidates.map((candidate) => (
              <label key={candidate.id} className="flex items-center gap-2 py-1 text-sm">
                <input type="checkbox" checked={selectedIds.includes(candidate.id)} disabled={action.isPending}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setSelected((ids) => checked ? [...ids, candidate.id] : ids.filter((id) => id !== candidate.id));
                  }} />
                <span>#{candidate.order_number} · {candidate.customer_name}
                  {candidate.table_number ? ` · ${t("manualOrder.table", { number: candidate.table_number })}` : ""}
                  {" · "}{formatCFA(candidate.total)}</span>
              </label>
            ))}
          </div>
          <Button type="button" variant="outline" disabled={!selectedIds.length || action.isPending}
            onClick={() => action.mutate("group")}>{t("restaurantGroup.join")}</Button>
        </details>
      )}
    </section>
  );
}
