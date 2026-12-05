import type { Order } from "@/hooks/useOrders";

export const isOpenRestaurantOrder = (order: Order) =>
  ["novo", "confirmado", "em_preparacao", "na_cozinha", "pronto"].includes(order.status);

export function openTableAccounts(orders: Order[], table: number, excluding?: Order) {
  const accounts = new Map<string, Order>();
  for (const order of orders) {
    if (order.source !== "manual" || order.consumption_option !== "comer_no_local"
      || order.table_number !== table || !isOpenRestaurantOrder(order) || order.payment_status === "validado"
      || order.id === excluding?.id
      || (excluding?.restaurant_group_id && order.restaurant_group_id === excluding.restaurant_group_id)) continue;
    const accountId = order.restaurant_group_id ?? order.id;
    if (!accounts.has(accountId)) accounts.set(accountId, order);
  }
  return [...accounts.values()];
}
