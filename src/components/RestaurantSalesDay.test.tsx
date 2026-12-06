import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RestaurantCashier } from "@/components/RestaurantCashier";
import { RestaurantSalesDay } from "@/components/RestaurantSalesDay";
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
