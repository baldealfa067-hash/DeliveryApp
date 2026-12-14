import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { MoveOrderTable } from "@/components/OrderManagement";
import type { Order } from "@/hooks/useOrders";

const { rpc, tables } = vi.hoisted(() => ({ rpc: vi.fn(), tables: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/components/RestaurantTables", () => ({ useRestaurantTables: tables }));

const order = { id: "test-order", business_id: "test-business", table_number: null } as Order;
const show = (existing = order) => {
  const query = new QueryClient();
  render(<QueryClientProvider client={query}><MoveOrderTable order={existing} /></QueryClientProvider>);
  return query;
};
const save = () => screen.getByRole("button", { name: "Guardar mesa" });
const select = () => screen.getByRole("combobox", { name: "Mesa de destino" });

beforeEach(async () => {
  rpc.mockReset();
  await i18n.changeLanguage("pt");
  tables.mockReturnValue({ data: [{ table_number: 6, occupied: false }, { table_number: 7, occupied: false }, { table_number: 8, occupied: true }], isError: false });
});
afterEach(cleanup);

it("makes the unsaved choice explicit and saves once with the requested destination, then refreshes orders and checkout", async () => {
  rpc.mockResolvedValue({ data: true, error: null });
  const qc = show();
  const refresh = vi.spyOn(qc, "invalidateQueries");
  expect(save()).toBeDisabled();
  expect(screen.getByRole("option", { name: /Mesa 8/ })).toBeDisabled();
  fireEvent.change(select(), { target: { value: "6" } });
  expect(screen.getByText(/só é atribuída/)).toBeVisible();
  expect(rpc).not.toHaveBeenCalled();
  fireEvent.click(save());
  await waitFor(() => expect(select()).toHaveValue(""));
  expect(rpc).toHaveBeenCalledExactlyOnceWith("move_manual_order_table", { p_order_id: "test-order", p_table_number: 6 });
  expect(refresh).toHaveBeenCalledWith({ queryKey: ["business-orders", "test-business"] });
  expect(refresh).toHaveBeenCalledWith({ queryKey: ["restaurant-cashier-queue", "test-business"] });
});
it("shows a refusal in place; does not silently clear the choice and allows selecting another table", async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { message: "Escolhe uma mesa livre." } })
    .mockResolvedValueOnce({ data: true, error: null });
  show();
  fireEvent.change(select(), { target: { value: "6" } });
  fireEvent.click(save());
  expect(await screen.findByRole("alert")).toHaveTextContent("Escolhe uma mesa livre.");
  expect(select()).toHaveValue("6");
  fireEvent.change(select(), { target: { value: "7" } });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(save());
  await waitFor(() => expect(select()).toHaveValue(""));
  expect(rpc).toHaveBeenLastCalledWith("move_manual_order_table", { p_order_id: "test-order", p_table_number: 7 });
});
it("does not offer the current table as a destination", () => {
  show({ ...order, table_number: 6 });
  expect(screen.getByRole("option", { name: /Mesa 6/ })).toBeDisabled();
  expect(screen.getByRole("option", { name: /Mesa 7/ })).toBeEnabled();
});
