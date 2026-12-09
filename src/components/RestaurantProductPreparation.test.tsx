import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { RestaurantProducts } from "./RestaurantProducts";

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from, rpc } }));

it("atribui produtos do menu a partir de Produtos e filtra os destinos gravados", async () => {
  await i18n.changeLanguage("pt");
  const items = [
    { id: "water", name: "Água", preparation_station: "kitchen" },
    { id: "pizza", name: "Pizza", preparation_station: "kitchen" },
  ];
  from.mockImplementation((table: string) => {
    const menuQuery = {
      order: () => menuQuery,
      range: async () => ({ data: items.map((item) => ({ ...item })), error: null }),
      then: (resolve: (rows: { data: typeof items; error: null }) => void) =>
        Promise.resolve({ data: table === "menu_items" ? items : [], error: null }).then(resolve),
    };
    return { select: () => ({ eq: () => menuQuery }) };
  });
  rpc.mockImplementation(async (_name, args) => {
    const item = items.find((entry) => entry.id === args.p_menu_item_id)!;
    item.preparation_station = args.p_station;
    return { error: null };
  });
  render(<QueryClientProvider client={new QueryClient()}>
    <MemoryRouter><RestaurantProducts businessId="restaurant" /></MemoryRouter>
  </QueryClientProvider>);

  fireEvent.mouseDown(screen.getByRole("tab", { name: "Cozinha e bar" }), { button: 0, ctrlKey: false });
  const water = await screen.findByRole("combobox", { name: "Destino de Água" });
  expect(water).toHaveValue("kitchen");
  fireEvent.change(water, { target: { value: "bar" } });
  await waitFor(() => expect(water).toHaveValue("bar"));
  expect(rpc).toHaveBeenCalledExactlyOnceWith("set_restaurant_menu_preparation_station", {
    p_business_id: "restaurant", p_menu_item_id: "water", p_station: "bar",
  });
  fireEvent.change(screen.getByRole("combobox", { name: "Estação" }), { target: { value: "bar" } });
  expect(screen.getByRole("combobox", { name: "Destino de Água" })).toBeVisible();
  expect(screen.queryByRole("combobox", { name: "Destino de Pizza" })).toBeNull();
});
