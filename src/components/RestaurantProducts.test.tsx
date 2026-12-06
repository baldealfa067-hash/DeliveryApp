import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { RestaurantProducts } from "./RestaurantProducts";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          order: () => table === "restaurant_products"
            ? { order: async () => ({ data: [{ id: "water", name: "Água", unit: "un", kind: "resale", menu_item_id: null, spending_category: "bar" }], error: null }) }
            : Promise.resolve({ data: [], error: null }),
        }),
      }),
    }),
  },
}));

it("offers every unit while editing an existing product and allows a custom unit", async () => {
  await i18n.changeLanguage("pt");
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
    <RestaurantProducts businessId="shop" />
  </MemoryRouter></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Editar produto" }));
  const dialog = within(screen.getByRole("dialog"));
  const category = dialog.getByRole("combobox", { name: "Categoria do gasto" });
  expect(category).toHaveValue("bar");
  expect(within(category).getAllByRole("option").map((option) => option.getAttribute("value")))
    .toEqual(["", "kitchen", "bar"]);
  fireEvent.change(category, { target: { value: "kitchen" } });
  expect(category).toHaveValue("kitchen");
  const unit = dialog.getByRole("combobox", { name: "Unidade" });
  expect(unit).toHaveValue("un");
  expect(within(unit).getByRole("option", { name: "Litro (L)" })).toBeInTheDocument();
  expect(within(unit).getByRole("option", { name: "Garrafa" })).toBeInTheDocument();
  fireEvent.change(unit, { target: { value: "garrafa" } });
  expect(unit).toHaveValue("garrafa");
  fireEvent.change(unit, { target: { value: "" } });
  const custom = dialog.getByRole("textbox", { name: "Nome da unidade" });
  expect(dialog.getByRole("button", { name: "Guardar" })).toBeDisabled();
  fireEvent.change(custom, { target: { value: "Fardo" } });
  expect(dialog.getByRole("button", { name: "Guardar" })).toBeEnabled();
});
