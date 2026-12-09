import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { RestaurantRecipes } from "./RestaurantRecipes";

const { rpc, from } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from } }));

it("guarda quantidades decimais na unidade de compra e mostra o custo e a margem por porção", async () => {
  await i18n.changeLanguage("pt");
  const dish = { id: "caldo", name: "Caldo", price: 1500 };
  const ingredient = { id: "arroz", name: "Arroz", unit: "kg", kind: "ingredient" };
  from.mockImplementation((table) => ({
    select: () => ({ eq: () => ({ order: () => ({
      order: async () => ({ data: table === "menu_items" ? [dish] : [ingredient], error: null }),
    }) }) }),
  }));
  let saved = [];
  rpc.mockImplementation(async (name, args) => {
    if (name === "get_restaurant_recipe") return { data: saved, error: null };
    saved = args.p_lines.map((line) => ({ ...line, unit_cost: 1000 }));
    return { error: null };
  });

  render(<QueryClientProvider client={new QueryClient()}>
    <MemoryRouter><RestaurantRecipes businessId="restaurant" onProducts={() => {}} /></MemoryRouter>
  </QueryClientProvider>);
  fireEvent.change(await screen.findByLabelText("Produto do menu"), { target: { value: dish.id } });
  fireEvent.change(await screen.findByLabelText("Ingrediente"), { target: { value: ingredient.id } });
  fireEvent.click(screen.getByRole("button", { name: "Adicionar ingrediente" }));
  fireEvent.change(screen.getByLabelText("Quantidade de Arroz"), { target: { value: "0,25" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("save_restaurant_recipe", {
    p_business_id: "restaurant", p_menu_item_id: dish.id,
    p_lines: [{ product_id: ingredient.id, quantity: 0.25, unit: "kg" }],
  }));
  expect(await screen.findByText(/^250\s+CFA$/)).toBeVisible();
  expect(screen.getByText(/^1\s?250\s+CFA \(83,3\s?%\)$/)).toBeVisible();
});
