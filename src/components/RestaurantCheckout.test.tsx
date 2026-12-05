import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { RestaurantCheckout } from "@/components/RestaurantCheckout";
import type { Order } from "@/hooks/useOrders";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

const atTable = (number: number, table: number, total: number): Order => ({
  id: String(number), order_number: number, table_number: table, business_id: "restaurant",
  source: "manual", consumption_option: "comer_no_local", status: "confirmado",
  total, items: [], payment_status: "pendente",
} as Order);

it("charges a grouped account directly from confirmed status and shows cash change", async () => {
  await i18n.changeLanguage("pt");
  rpc.mockResolvedValue({ error: null });
  const order = { ...atTable(41, 1, 3000), restaurant_group_id: "bill" };
  const sameBill = { ...atTable(42, 1, 2000), restaurant_group_id: "bill" };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RestaurantCheckout order={order} orders={[order, sameBill, atTable(43, 1, 12000)]}
        onOpenOrder={vi.fn()} />
    </QueryClientProvider>,
  );

  expect(screen.getByRole("button", { name: "#42" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "#43" })).not.toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Imprimir recibo da conta" })).toHaveLength(1);
  expect(screen.queryByRole("textbox", { name: "Valor recebido" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cobrar" }));
  const amount = screen.getByRole("textbox", { name: "Valor recebido" });
  const confirm = screen.getByRole("button", { name: "Confirmar pagamento recebido" });
  fireEvent.change(amount, { target: { value: "4000" } });
  expect(confirm).toBeDisabled();
  fireEvent.change(amount, { target: { value: "10000" } });
  expect(screen.getByText(/Troco/)).toHaveTextContent(/5\s?000\sCFA/);
  fireEvent.click(confirm);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("confirm_restaurant_checkout", {
    p_order_id: "41", p_order_ids: ["41", "42"], p_expected_total: 5000, p_method: "cash", p_received: 10000,
  }));
});
