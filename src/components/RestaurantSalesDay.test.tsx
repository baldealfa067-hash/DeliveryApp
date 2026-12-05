import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RestaurantCashier } from "@/components/RestaurantCashier";
import { RestaurantSalesDay } from "@/components/RestaurantSalesDay";
import i18n from "@/i18n";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

it("queries the selected date and follows the new business day when showing today", async () => {
  await i18n.changeLanguage("pt");
  rpc.mockImplementation(async (_name, { p_from }) => ({
    data: p_from === "2026-12-03" ? [{ amount: 138500, order_count: 15 }] :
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
