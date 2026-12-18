import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { AddOrderItemsDialog } from "./AddOrderItemsDialog";
import type { Order } from "@/hooks/useOrders";
const { rpc, menu } = vi.hoisted(() => ({ rpc: vi.fn(), menu: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  rpc, from: () => ({ select: () => ({ eq: () => ({ order: menu }) }) }),
} }));
beforeEach(async () => {
  await i18n.changeLanguage("pt");
  rpc.mockReset();
  rpc.mockResolvedValue({ error: null, data: {} });
  menu.mockResolvedValue({ error: null, data: [{ id: "pizza", name: "Pizza", price: 1000,
    is_orderable: true, track_stock: true, stock_qty: 5, promotion_enabled: false }] });
});
const order = { id: "order", order_number: 346, business_id: "business", total: 2000,
  delivery_fee: 500, source: "manual", status: "confirmado", consumption_option: "para_levar",
  payment_status: "pendente", payment_method: "entrega", payment_proof_url: null } as Order;
function mount(value = order, staff = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(<QueryClientProvider client={client}><AddOrderItemsDialog order={value} staff={staff} /></QueryClientProvider>);
  return invalidate;
}
it.each(["para_levar", "comer_no_local", "entrega"])("submits products from the cashier for %s", async consumption_option => {
  const invalidate = mount({ ...order, consumption_option });
  fireEvent.click(screen.getByRole("button", { name: "Adicionar produtos" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(await dialog.findByRole("button", { name: "Adicionar Pizza" }));
  expect(dialog.getByRole("heading", { name: "Adicionar ao pedido #346" })).toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: "Confirmar produtos adicionais" }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("append_order_items", {
    p_order_id: "order", p_items: [{ menu_item_id: "pizza", qty: 1 }],
    p_expected_total: 1000, p_expected_order_total: 2000, p_request_id: expect.any(String),
  }));
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["restaurant-cashier-queue"] }));
});
it("uses the same request after a network failure and prevents simultaneous clicks", async () => {
  let finish: (value: unknown) => void = () => {};
  rpc.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  mount({ ...order, source: "app", consumption_option: "entrega" }, false);
  fireEvent.click(screen.getByRole("button", { name: "Adicionar produtos" }));
  fireEvent.click(await screen.findByRole("button", { name: "Adicionar Pizza" }));
  const confirm = screen.getByRole("button", { name: "Confirmar produtos adicionais" });
  fireEvent.click(confirm); fireEvent.click(confirm);
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  finish({ error: { message: "offline" } });
  await waitFor(() => expect(confirm).not.toBeDisabled());
  fireEvent.click(confirm);
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
  expect(rpc.mock.calls[1][1]).toEqual(rpc.mock.calls[0][1]);
});

it.each([
  ["manual","68acd885-2cde-44c9-b174-2525a9091b7d",9500],
  ["app","68acd885-2cde-44c9-b174-2525a9091b7d",8050],
  ["manual","another-business",8050],
] as const)("matches pricing for %s in %s", async (source, business_id, expected) => {
  menu.mockResolvedValue({ error: null, data: [{ id: "atieke", name: "Atiéké Poisson", price: 9500,
    is_orderable: true, track_stock: false, promotion_enabled: true, promotion_percent: 15 }] });
  mount({ ...order, source, business_id, consumption_option: source === "app" ? "entrega" : "comer_no_local" });
  fireEvent.click(screen.getByRole("button", { name: "Adicionar produtos" }));
  fireEvent.click(await screen.findByRole("button", { name: "Adicionar Atiéké Poisson" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getAllByText(expected.toLocaleString("pt-PT") + " FCFA").length).toBeGreaterThan(0);
  if (expected === 9500) expect(dialog.queryByText((8050).toLocaleString("pt-PT") + " FCFA")).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: "Confirmar produtos adicionais" }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("append_order_items", expect.objectContaining({
    p_items: [{ menu_item_id: "atieke", qty: 1 }], p_expected_total: expected, p_expected_order_total: 2000,
  })));
});
