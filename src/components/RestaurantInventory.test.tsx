import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { RestaurantInventory } from "./RestaurantOperations";

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from, rpc } }));

it("regista a saída em unidades, reutiliza a referência após uma falha e mostra o saldo", async () => {
  await i18n.changeLanguage("pt");
  let balance = 9;
  from.mockImplementation((table: string) => ({
    select: () => ({ eq: () => (table === "menu_items" ? Promise.resolve({ data: [], error: null })
      : { order: () => ({ order: async () => ({
        data: [{ id: "fish", name: "Peixe", unit: "un", purchase_by_weight: true, track_inventory: true, inventory_qty: balance }],
        error: null,
      }) }) }) }),
  }));
  rpc.mockResolvedValueOnce({ error: { message: "Ligação interrompida" } }).mockImplementationOnce(async () => {
    balance -= 5;
    return { error: null };
  });

  render(<QueryClientProvider client={new QueryClient()}>
    <RestaurantInventory businessId="restaurant" />
  </QueryClientProvider>);
  expect(await screen.findByText("9 un")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Registar saída" }));
  const amount = screen.getByRole("spinbutton", { name: "Quantidade a retirar (un)" });
  const confirm = screen.getByRole("button", { name: "Confirmar" });
  fireEvent.change(amount, { target: { value: "5.5" } });
  expect(confirm).toBeDisabled();
  fireEvent.change(amount, { target: { value: "10" } });
  expect(confirm).toBeDisabled();
  fireEvent.change(amount, { target: { value: "5" } });
  fireEvent.click(confirm);
  await waitFor(() => expect(confirm).toBeEnabled());
  fireEvent.click(confirm);
  expect(await screen.findByText("4 un")).toBeVisible();
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenCalledWith("adjust_restaurant_inventory", {
    p_product_id: "fish", p_delta: -5, p_reason: "Saída para a cozinha", p_movement_id: expect.any(String),
  });
  expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
});
