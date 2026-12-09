import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { RestaurantPreparationBoard } from "./RestaurantPreparation";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

it("mostra quantidades e preços da estação ativa e os seus totais históricos", async () => {
  await i18n.changeLanguage("pt");
  rpc.mockImplementation(async (name, args) => {
    const kitchen = args.p_station === "kitchen";
    const station = args.p_station;
    const order = {
      order_id: "mixed-order", order_number: "71", table_number: 5,
      created_at: "2026-12-08T12:30:00Z",
    };
    const item = kitchen
      ? { line_key: "pizza", item_name: "Pizza", quantity: 1, unit_price: 7000 }
      : { line_key: "sumo", item_name: "Sumo", quantity: 2, unit_price: 1000 };
    if (name === "get_restaurant_preparation_items") return { data: [{ ...order, ...item, station, ready: false }], error: null };
    return { data: {
      orders: [{ ...order, status: "concluido", finished_at: order.created_at, items: [item], order_value: item.quantity * item.unit_price }],
      ticket_count: 1, sold_orders: 1, sold_units: item.quantity, total_sold: item.quantity * item.unit_price, missing_prices: 0,
    }, error: null };
  });
  const queryClient = new QueryClient();
  const view = (station: "kitchen" | "bar") => <QueryClientProvider client={queryClient}>
    <RestaurantPreparationBoard key={station} businessId="restaurant" station={station} />
  </QueryClientProvider>;
  const { rerender } = render(view("kitchen"));
  expect(await screen.findByText(/^7000\s+CFA por unidade$/)).toBeVisible();
  expect(screen.queryByText("Sumo", { exact: false })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Histórico" }));
  const kitchenTotal = await screen.findByText("Total vendido");
  expect(within(kitchenTotal.parentElement!).getByText(/^7000\s+CFA$/)).toBeVisible();
  expect(screen.queryByText("Sumo", { exact: false })).toBeNull();

  rerender(view("bar"));
  expect(await screen.findByText(/^1000\s+CFA por unidade$/)).toBeVisible();
  expect(screen.queryByText("Pizza", { exact: false })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Histórico" }));
  const barTotal = await screen.findByText("Total vendido");
  expect(within(barTotal.parentElement!).getByText(/^2000\s+CFA$/)).toBeVisible();
  expect(screen.queryByText("Pizza", { exact: false })).toBeNull();
  expect(rpc.mock.calls.map(([name, args]) => [name, args.p_station])).toEqual([
    ["get_restaurant_preparation_items", "kitchen"], ["get_restaurant_preparation_history", "kitchen"],
    ["get_restaurant_preparation_items", "bar"], ["get_restaurant_preparation_history", "bar"],
  ]);
});
