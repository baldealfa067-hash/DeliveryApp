import type { Order } from "@/hooks/useOrders";

export function isFullRestaurantOffer(order: Pick<Order, "items" | "total">) {
  return Number(order.total) === 0 && order.items.length > 0
    && order.items.every((item) => item.complimentary === true);
}

export const isOpenRestaurantOrder = (order: Order) =>
  !isFullRestaurantOffer(order) && ["novo", "confirmado", "em_preparacao", "na_cozinha", "pronto"].includes(order.status);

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

export function openRestaurantAccountMembers(order: Order, orders: Order[]): Order[] {
  if (!isOpenRestaurantOrder(order) || order.payment_status !== "pendente" || order.source !== "manual"
    || !["comer_no_local", "para_levar"].includes(order.consumption_option)) return [];
  return orders.filter((candidate) =>
    candidate.business_id === order.business_id && candidate.source === "manual"
    && candidate.consumption_option === order.consumption_option && candidate.payment_status === "pendente"
    && isOpenRestaurantOrder(candidate) && (candidate.id === order.id
      || (!!order.restaurant_group_id && candidate.restaurant_group_id === order.restaurant_group_id
        && candidate.table_number === order.table_number)),
  );
}
