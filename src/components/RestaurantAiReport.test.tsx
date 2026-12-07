import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RestaurantAiReport } from "@/components/RestaurantAiReport";
import i18n from "@/i18n";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/hooks/useRestaurantBusinessDay", () => ({ useRestaurantBusinessDay: () => "2026-12-07" }));

it("opens a commercial-day report for the selected restaurant and preserves unknown costs", async () => {
  await i18n.changeLanguage("pt");
  rpc.mockResolvedValue({ data: { gross_profit: null, sales_without_cost: 2 }, error: null });
  render(<QueryClientProvider client={new QueryClient()}><RestaurantAiReport businessId="venue" /></QueryClientProvider>);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Qual é o lucro?" } });
  fireEvent.click(screen.getByRole("button", { name: "Perguntar" }));
  expect(await screen.findByText("Lucro bruto")).toBeVisible();
  expect(screen.getAllByText("Indisponível")).toHaveLength(2);
  expect(rpc).toHaveBeenCalledWith("itudoo_ai_profit_summary", { p_business_id: "venue", p_from: "2026-12-07", p_to: "2026-12-07" });
  fireEvent.click(screen.getByRole("button", { name: "Nova conversa" }));
  expect(screen.queryByText("Lucro bruto")).not.toBeInTheDocument();
});
