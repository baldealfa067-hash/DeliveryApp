import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RestaurantCashier } from "@/components/RestaurantCashier";
import { RestaurantSalesDay } from "@/components/RestaurantSalesDay";
import { RestaurantPosSales } from "@/components/RestaurantPosSales";
import i18n from "@/i18n";

const { rpc, printTicket } = vi.hoisted(() => ({ rpc: vi.fn(), printTicket: vi.fn() }));
vi.mock("@/lib/restaurantPrint", async (load) => ({ ...await load<typeof import("@/lib/restaurantPrint")>(), printTicket }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

it("queries the selected date and follows the new business day when showing today", async () => {
  await i18n.changeLanguage("pt");
  rpc.mockImplementation(async (name, { p_from }) => ({
    data: name !== "get_restaurant_pos_sales" ? [] : p_from === "2026-12-03" ? [{ amount: 138500, order_count: 15, order_numbers: ["54"], sold_on: "2026-12-03", origin: "manual" }] :
      p_from === "2026-12-06" ? [{ amount: 5000, order_count: 1 }] : [],
    error: null,
  }));
  const client = new QueryClient();
  const screenFor = (businessDay: string) => <QueryClientProvider client={client}>
    <RestaurantSalesDay businessId="venue" userId="owner" businessDay={businessDay} all />
  </QueryClientProvider>;
  const { rerender } = render(screenFor("2026-12-05"));
  expect(await screen.findByText("0 CFA")).toBeVisible();
  const picker = screen.getByLabelText("Dia");
  fireEvent.change(picker, { target: { value: "2026-12-03" } });
  expect(await screen.findByText(/138\s?500 CFA/)).toBeVisible();
  expect(rpc).toHaveBeenCalledWith("get_restaurant_pos_sales", {
    p_business_id: "venue", p_from: "2026-12-03", p_until: "2026-12-04", p_all: true,
  });
  fireEvent.click(screen.getByRole("button", { name: "Imprimir vendas do dia" }));
  expect(printTicket).toHaveBeenCalledWith("Histórico de vendas", expect.objectContaining({
    meta: ["2026-12-03"],
    rows: [expect.objectContaining({ detail: expect.stringContaining("#54"), value: expect.stringMatching(/138\s?500\sCFA/) })],
  }));
  fireEvent.change(picker, { target: { value: "2026-12-05" } });
  expect(await screen.findByText("0 CFA")).toBeVisible();
  rerender(screenFor("2026-12-06"));
  expect(await screen.findByText(/5\s?000 CFA/)).toBeVisible();
  expect(picker).toHaveValue("2026-12-06");
});

it("shows the cashier's own sales and keeps the receipts on the selected date", async () => {
  await i18n.changeLanguage("pt");
  rpc.mockClear();
  rpc.mockResolvedValue({ data: [], error: null });
  render(<QueryClientProvider client={new QueryClient()}>
    <RestaurantCashier businessId="venue" businessName="Loja" userId="operator" view="paid" />
  </QueryClientProvider>);
  const picker = await screen.findByLabelText("Dia");
  fireEvent.change(picker, { target: { value: "2026-12-03" } });
  await screen.findByText("Recibos do dia");
  expect(rpc).toHaveBeenCalledWith("get_restaurant_pos_sales", {
    p_business_id: "venue", p_from: "2026-12-03", p_until: "2026-12-04", p_all: false,
  });
  expect(rpc).toHaveBeenCalledWith("get_restaurant_cashier_receipts", {
    p_business_id: "venue", p_day: "2026-12-03",
  });
});

it("prints the administrator's selected hours in Bissau time", async () => {
  await i18n.changeLanguage("pt");
  rpc.mockImplementation(async (name) => ({
    data: name === "get_restaurant_pos_sales_window" ? {
      rows: [{
        sold_at: "2026-12-05T10:15:00Z", sold_on: "2026-12-05", origin: "manual",
        employee_id: "a", employee_name: "Caixa", amount: 5000, order_count: 1, order_numbers: ["54"],
      }],
      credit: { sold: 0, received: 0 },
    } : [],
    error: null,
  }));
  render(<QueryClientProvider client={new QueryClient()}>
    <RestaurantPosSales businessId="venue" userId="owner" businessDay="2026-12-06" all />
  </QueryClientProvider>);
  fireEvent.change(screen.getByLabelText("Período"), { target: { value: "hours" } });
  fireEvent.change(screen.getByLabelText("De (data e hora)"), { target: { value: "2026-12-05T09:00" } });
  fireEvent.change(screen.getByLabelText("Até (data e hora)"), { target: { value: "2026-12-05T11:00" } });
  await screen.findByText(/10:15.*Manual/);
  expect(rpc).toHaveBeenCalledWith("get_restaurant_pos_sales_window", {
    p_business_id: "venue", p_start_at: "2026-12-05T09:00:00.000Z", p_end_at: "2026-12-05T11:00:00.000Z",
  });
  fireEvent.click(screen.getByRole("button", { name: "Imprimir histórico" }));
  expect(printTicket).toHaveBeenLastCalledWith("Histórico de vendas", expect.objectContaining({
    meta: [expect.stringMatching(/09:00.*11:00.*Hora de Bissau/)],
    rows: [expect.objectContaining({ detail: expect.stringContaining("#54"), label: expect.stringContaining("10:15") })],
  }));
  fireEvent.change(screen.getByLabelText("Até (data e hora)"), { target: { value: "2026-12-05T08:00" } });
  expect(screen.getByRole("alert")).toHaveTextContent("hora final");
  expect(screen.queryByRole("button", { name: "Imprimir histórico" })).not.toBeInTheDocument();
});
