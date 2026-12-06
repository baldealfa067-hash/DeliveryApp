import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RestaurantPurchases } from "@/components/RestaurantOperations";
import i18n from "@/i18n";

it("keeps the product list and filters by a name typed without accents", async () => {
  await i18n.changeLanguage("pt");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const scroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
  try {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    client.setQueryData(["restaurant-products", "venue"], [
      { id: "sugar", name: "Açúcar", unit: "kg", spending_category: "kitchen" },
      { id: "oil", name: "Azeite", unit: "L", spending_category: "kitchen" },
    ]);
    client.setQueryData(["restaurant-suppliers", "venue"], []);
    client.setQueryDefaults(["restaurant-purchases", "venue"], { enabled: false });
    render(<QueryClientProvider client={client}><RestaurantPurchases businessId="venue" /></QueryClientProvider>);
    const picker = screen.getByRole("button", { name: "Selecionar produto" });
    fireEvent.click(picker);
    const list = within(screen.getByRole("listbox"));
    expect(list.getAllByRole("option")).toHaveLength(2);
    fireEvent.change(screen.getByRole("combobox", { name: "Pesquisar produtos" }), { target: { value: "acuc" } });
    expect(list.getAllByRole("option")).toHaveLength(1);
    fireEvent.click(list.getByRole("option", { name: /Açúcar/ }));
    expect(screen.getByText(/Açúcar · kg/)).toBeVisible();
    const quantity = screen.getByLabelText("Quantidade");
    const total = screen.getByLabelText("Valor total da compra");
    const unitCost = screen.getByLabelText("Custo unitário");

    fireEvent.change(quantity, { target: { value: "12" } });
    fireEvent.change(total, { target: { value: "2000" } });

    expect(unitCost).toHaveValue("166.67");
    expect(unitCost).toHaveAttribute("readonly");

    fireEvent.change(quantity, { target: { value: "20" } });
    expect(unitCost).toHaveValue("100.00");

    fireEvent.change(total, { target: { value: "3000" } });
    expect(unitCost).toHaveValue("150.00");

    fireEvent.click(picker);
    expect(within(screen.getByRole("listbox")).getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option", { name: /Azeite/ })).toBeVisible();
  } finally {
    Element.prototype.scrollIntoView = scroll;
    vi.unstubAllGlobals();
  }
});
