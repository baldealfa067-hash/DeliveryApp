import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { RestaurantMarketLists } from "./RestaurantMarketLists";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), print: vi.fn(), pdf: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc, from: mocks.from } }));
vi.mock("@/lib/restaurantPrint", () => ({ printTicket: mocks.print, downloadReceiptPdf: mocks.pdf }));
vi.mock("@/components/RestaurantOperations", () => ({
  useCatalog: () => ({ data: [{ id: "rice", name: "Arroz", unit: "kg" }, { id: "juice", name: "Sumo", unit: "un" }] }),
  useSuppliers: () => ({ data: [{ id: "vendor", name: "Fornecedor A" }] }),
}));
vi.mock("@/hooks/useRestaurantBusinessDay", () => ({ todayInBissau: () => "2026-12-14", useRestaurantBusinessDay: () => "2026-12-14" }));

let saved: Record<string, unknown>[] = [];
beforeEach(async () => {
  await i18n.changeLanguage("pt"); saved = [];
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.from.mockImplementation(() => ({
    select() { return this; }, eq() { return this; },
    order() { return this; }, single: async () => ({ data: saved[0], error: null }),
    then(done: (response: unknown) => void) { done({ data: [...saved], error: null }); },
  }));
  mocks.rpc.mockImplementation(async (name, args) => {
    if (name === "save_restaurant_market_list_cash") saved = [{
      id: args.p_id, business_id: args.p_business_id, planned_on: args.p_planned_on,
      preferred_supplier_id: args.p_supplier_id ?? null, preferred_supplier_name: args.p_supplier_id ? "Fornecedor A" : null,
      lines: args.p_lines.map((l: { product_id: string }) => ({ ...l, name: l.product_id === "rice" ? "Arroz" : "Sumo", unit: l.product_id === "rice" ? "kg" : "un" })),
      cash_handed: args.p_cash_handed ?? null, validated_at: null
    }];
    return { data: args.p_id, error: null };
  });
});
afterEach(cleanup);

it("saves and exports a grouped draft before allowing a debt on one validated batch", async () => {
  render(<QueryClientProvider client={new QueryClient()}><RestaurantMarketLists businessId="test" businessName="Restaurante Teste" /></QueryClientProvider>);
  fireEvent.change(screen.getByRole("searchbox", { name: "Pesquisar produtos" }), { target: { value: "arroz" } });
  expect(screen.queryByRole("button", { name: "Adicionar Sumo" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Adicionar Arroz" }));
  fireEvent.click(screen.getByRole("button", { name: "Bar e bebidas" }));
  fireEvent.click(screen.getByRole("button", { name: "Adicionar Sumo" }));
  fireEvent.change(screen.getByLabelText("Dinheiro entregue (FCFA, opcional)"), { target: { value: "60000" } });
  const estimate = screen.getAllByLabelText("Valor previsto do artigo (FCFA, opcional)");
  fireEvent.change(estimate[0], { target: { value: "6000" } });
  fireEvent.change(estimate[1], { target: { value: "8000" } });
  expect(screen.getByText("Sobra prevista")).toBeVisible();
  expect(screen.getByText(/46\s?000/)).toBeVisible();
  fireEvent.change(estimate[1], { target: { value: "65000" } });
  expect(screen.getByText("Acima do valor entregue")).toBeVisible();
  fireEvent.change(estimate[1], { target: { value: "8000" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar ficha" }));
  const pdf = await screen.findByRole("button", { name: "Baixar PDF" });
  expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(["save_restaurant_market_list_cash"]);
  fireEvent.click(pdf);
  fireEvent.click(screen.getByRole("button", { name: "Imprimir ficha" }));
  expect(mocks.rpc.mock.calls[0][1].p_cash_handed).toBe(60000);
  const expected = expect.objectContaining({ meta: expect.arrayContaining([expect.stringMatching(/Dinheiro entregue: 60\s?000/), expect.stringMatching(/Sobra prevista: 46\s?000/)]), rows: [
    { label: "Cozinha" }, expect.objectContaining({ label: "[ ] Arroz", value: "1 kg" }),
    { label: "Bar e bebidas" }, expect.objectContaining({ label: "[ ] Sumo", value: "1 un" }),
  ] });
  expect(mocks.pdf).toHaveBeenCalledWith("Lista de Feira", expected, expect.stringMatching(/\.pdf$/));
  expect(mocks.print).toHaveBeenCalledWith("Lista de Feira", expected);
  fireEvent.click(screen.getByRole("button", { name: "Conferir mercadoria" }));
  fireEvent.change(screen.getByLabelText("Meio de pagamento"), { target: { value: "unpaid" } });
  const validate = screen.getByRole("button", { name: "Validar compra" });
  expect(validate).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Fornecedor (obrigatório)"), { target: { value: "vendor" } });
  const price = screen.getAllByLabelText("Valor real do artigo (FCFA)");
  fireEvent.change(price[0], { target: { value: "6000" } });
  fireEvent.change(price[1], { target: { value: "2000" } });
  fireEvent.click(validate);
  await waitFor(() => expect(mocks.rpc).toHaveBeenLastCalledWith("validate_restaurant_market_list", expect.objectContaining({
    p_supplier_id: "vendor", p_lines: [{ product_id: "rice", quantity: 1, line_total: 6000, category: "kitchen" },
      { product_id: "juice", quantity: 1, line_total: 2000, category: "bar" }],
  })));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Validar compra" })).not.toBeInTheDocument());
});
