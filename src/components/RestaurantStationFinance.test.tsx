import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { RestaurantExpenses, RestaurantFinance } from "./RestaurantOperations";

const { rpc, from, insert } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), insert: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from } }));
vi.mock("@/hooks/useRestaurantBusinessDay", () => ({ todayInBissau: () => "2026-12-09" }));

beforeEach(async () => {
  await i18n.changeLanguage("pt");
  rpc.mockReset();
  from.mockReset();
  insert.mockReset();
});

it("mostra vendas e gastos separados por área para o período escolhido", async () => {
  rpc.mockImplementation(async (name) => ({ error: null, data: name === "get_restaurant_station_finance" ? [
    { station: "bar", sold_orders: 2, sold_units: 4, revenue: 2000, purchase_count: 1, purchases: 1500, expense_count: 2, expenses: 1000 },
    { station: "kitchen", sold_orders: 1, sold_units: 2, revenue: 5000, purchase_count: 2, purchases: 3500, expense_count: 1, expenses: 450 },
    { station: "unassigned", sold_orders: 1, sold_units: 1, revenue: 1000, purchase_count: 0, purchases: 0, expense_count: 0, expenses: 0 },
  ] : name === "get_restaurant_finance_period" ? { items: [], result: null } : [] }));
  render(<QueryClientProvider client={new QueryClient()}><RestaurantFinance businessId="restaurant" /></QueryClientProvider>);

  const bars = await screen.findAllByRole("article");
  const bar = within(bars[0]);
  const kitchen = within(bars[1]);
  expect(bar.getByRole("heading", { name: "Bar" })).toBeVisible();
  expect(bar.getByText("Compras (1)")).toBeVisible();
  expect(bar.getByText("Despesas (2)")).toBeVisible();
  expect(bar.getByText(/^2500\sCFA$/)).toBeVisible();
  expect(kitchen.getByRole("heading", { name: "Cozinha" })).toBeVisible();
  expect(kitchen.getByText(/^5000\sCFA$/)).toBeVisible();
  expect(kitchen.getByText(/^3950\sCFA$/)).toBeVisible();
  expect(screen.getByRole("heading", { name: "Sem área atribuída" })).toBeVisible();

  fireEvent.change(screen.getByRole("combobox"), { target: { value: "day" } });
  await screen.findByRole("heading", { name: "Bar" });
  expect(rpc).toHaveBeenCalledWith("get_restaurant_station_finance", {
    p_business_id: "restaurant", p_from: "2026-12-09", p_to: "2026-12-09",
  });
});

it("guarda a área escolhida numa despesa operacional", async () => {
  rpc.mockResolvedValue({ data: [], error: null });
  insert.mockResolvedValue({ error: null });
  from.mockImplementation(() => ({
    insert,
    select: () => {
      const query = {
        eq: () => query, order: () => query, range: async () => ({ data: [], error: null }),
        then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }),
      };
      return query;
    },
  }));
  render(<QueryClientProvider client={new QueryClient()}><RestaurantExpenses businessId="restaurant" /></QueryClientProvider>);

  fireEvent.change(screen.getByLabelText("Categoria do gasto"), { target: { value: "bar" } });
  fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: "Gelo" } });
  fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "500" } });
  fireEvent.click(screen.getByRole("button", { name: "Registar despesa" }));
  await waitFor(() => expect(insert).toHaveBeenCalledWith(expect.objectContaining({
    business_id: "restaurant", kind: "operational", category: "bar", amount: 500,
  })));
});
