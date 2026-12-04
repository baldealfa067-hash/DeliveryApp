import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CancelReadyOrder } from "@/components/CancelReadyOrder";
import i18n from "@/i18n";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

it("requires both a reason and a refund confirmation to void a paid order", async () => {
  await i18n.changeLanguage("pt");
  rpc.mockResolvedValue({ error: null });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CancelReadyOrder orderId="paid-order" orderNumber={54} ownerCancellation mayBePaid />
    </QueryClientProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Anular pedido" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  const confirm = dialog.getByRole("button", { name: "Anular pedido" });
  expect(confirm).toBeDisabled();
  fireEvent.change(dialog.getByRole("textbox", { name: "Motivo da anulação" }), { target: { value: "Pedido duplicado" } });
  expect(confirm).toBeDisabled();
  fireEvent.click(dialog.getByRole("checkbox", { name: /já devolvi/ }));
  fireEvent.click(confirm);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("void_restaurant_order", {
    p_order_id: "paid-order", p_reason: "Pedido duplicado", p_refund_confirmed: true,
  }));
});
