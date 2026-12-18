import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RestaurantCashier } from "./RestaurantCashier";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/hooks/useRestaurantBusinessDay", () => ({ useRestaurantBusinessDay: () => "2026-12-16" }));
vi.mock("@/components/RestaurantCashierSettings", () => ({
  useRestaurantCashierSettings: () => ({ isSuccess: true, data: { mode: "opening" } }),
}));
vi.mock("@/components/RestaurantCashierSessions", () => ({ RestaurantCashierSessions: () => <div>Turno acumulado</div> }));
vi.mock("@/components/RestaurantSalesDay", () => ({ RestaurantSalesDay: () => null }));
vi.mock("@/components/RestaurantCashierQueue", () => ({ RestaurantCashierHistory: () => null }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({
  t: (key: string, params?: { defaultValue?: string; method?: string }) => params?.defaultValue ?? params?.method ?? (key === "cashierOpening.dailyCount" ? "Contagem diária" : key === "cashierOpening.confirmDailyCount" ? "Confirmar contagem do dia" : key),
}) }));

const akHouse = "68acd885-2cde-44c9-b174-2525a9091b7d";

function setup(businessId = akHouse) {
  rpc.mockImplementation((name) => name === "get_restaurant_cashier_day" ? { single: async () => ({
    data: { sale_count: 8, cash: 72000, orange: 0, counted_cash: null, counted_orange: null,
      expected_cash: null, expected_orange: null, expected_sales: null },
    error: null,
  }) } : Promise.resolve({ data: name === "get_ak_house_cashier_daily_closure" ? [] : null, error: null }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>
    <RestaurantCashier businessId={businessId} businessName="Teste" userId="operator-test" />
  </QueryClientProvider>);
  return client;
}

afterEach(() => { cleanup(); rpc.mockReset(); });

describe("Contagem diária da caixa em modo por turno", () => {
  it("confirma somente o dia, com valor contado explícito, e nunca chama fecho de turno", async () => {
    setup();
    expect(screen.queryByText("Turno acumulado")).not.toBeInTheDocument();
    const confirm = await screen.findByRole("button", { name: "Confirmar contagem do dia" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText("cashier.cash"), { target: { value: "72000" } });
    fireEvent.change(screen.getByLabelText("cashier.orange_money"), { target: { value: "0" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("save_restaurant_cashier_count", {
      p_business_id: akHouse, p_day: "2026-12-16", p_cash: 72000, p_orange: 0,
    }));
    expect(rpc.mock.calls.every(([name]) =>
      ["get_restaurant_cashier_day", "save_restaurant_cashier_count"].includes(name))).toBe(true);
  });

  it("separa o turno acumulado e volta ao dia atual", async () => {
    setup();
    await screen.findByRole("button", { name: "Confirmar contagem do dia" });
    fireEvent.click(screen.getByRole("button", { name: "cashierOpening.shiftHistory" }));
    expect(screen.getByText("Turno acumulado")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirmar contagem do dia" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Contagem diária" }));
    expect(await screen.findByRole("button", { name: "Confirmar contagem do dia" })).toBeInTheDocument();
  });

  it("reflete novos recebimentos sem gravar uma contagem", async () => {
    const client = setup();
    await screen.findByRole("button", { name: "Confirmar contagem do dia" });
    rpc.mockImplementation(() => ({ single: async () => ({
      data: { sale_count: 9, cash: 72500, orange: 0, counted_cash: 72000, counted_orange: 0,
        expected_cash: 72000, expected_orange: 0, expected_sales: 8 }, error: null,
    }) }));
    await client.invalidateQueries({ queryKey: ["restaurant-cashier"] });
    expect(await screen.findByText("cashierOpening.dailyCountChanged")).toBeInTheDocument();
    expect(rpc.mock.calls.every(([name]) => name === "get_restaurant_cashier_day")).toBe(true);
  });

  it("não altera o modo de leitura de outros restaurantes", async () => {
    setup("outro-restaurante");
    fireEvent.click(screen.getByRole("button", { name: "cashierOpening.dailyHistory" }));
    expect(await screen.findByLabelText("cashier.cash")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Confirmar contagem do dia" })).not.toBeInTheDocument();
  });

  it("selecionar a data antiga não grava nem fecha automaticamente", async () => {
    setup();
    await screen.findByRole("button", { name: "Confirmar contagem do dia" });
    fireEvent.change(screen.getByLabelText("cashier.day"), { target: { value: "2026-12-15" } });
    expect(await screen.findByLabelText("cashier.cash")).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Confirmar contagem do dia" })).not.toBeInTheDocument();
    expect(rpc.mock.calls.every(([name]) => ["get_restaurant_cashier_day", "get_ak_house_cashier_daily_closure"].includes(name))).toBe(true);
  });
});
