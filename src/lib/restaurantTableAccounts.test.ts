import { expect, it } from "vitest";
import type { Order } from "@/hooks/useOrders";
import { openRestaurantAccountMembers } from "./restaurantTableAccounts";

it("only combines open orders for the same account, table and restaurant", () => {
  const order = (id: string, changes: Partial<Order> = {}) => ({
    id, business_id: "restaurant", source: "manual", consumption_option: "comer_no_local",
    table_number: 1, restaurant_group_id: "account", status: "confirmado", payment_status: "pendente",
    ...changes,
  }) as Order;
  const first = order("122");
  const second = order("130");
  const orders = [
    first, second,
    order("separate", { restaurant_group_id: "another-account" }),
    order("previous", { status: "concluido" }),
    order("paid", { payment_status: "validado" }),
    order("moved", { table_number: 2 }),
    order("another-restaurant", { business_id: "another-restaurant" }),
  ];
  expect(openRestaurantAccountMembers(first, orders)).toEqual([first, second]);
  expect(openRestaurantAccountMembers(orders[3], orders)).toEqual([]);
  expect(openRestaurantAccountMembers(orders[2], orders)).toEqual([orders[2]]);
});

it("excludes full gifts while preserving partially discounted orders in the same bill", () => {
  const base = { business_id: "restaurant", source: "manual", consumption_option: "comer_no_local",
    table_number: 1, restaurant_group_id: "account", status: "confirmado", payment_status: "pendente" };
  const full = { ...base, id: "gift", total: 0, items: [{ name: "Water", qty: 1, price: 0, complimentary: true }] } as Order;
  const partial = { ...base, id: "partial", total: 500, items: [...full.items, { name: "Coffee", qty: 1, price: 500 }] } as Order;
  expect(openRestaurantAccountMembers(full, [full, partial])).toEqual([]);
  expect(openRestaurantAccountMembers(partial, [full, partial])).toEqual([partial]);
});
