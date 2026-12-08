import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useCreateOrder } from "./useOrders";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

it("submits a QR order with no customer session and returns its table confirmation number", async () => {
  rpc.mockResolvedValueOnce({ data: 42, error: null });
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useCreateOrder(), { wrapper });

  await act(async () => {
    await expect(result.current.mutateAsync({
      businessId: "restaurant", customerId: null, customerName: "Ana", customerPhone: "",
      tableQrToken: "table-token", guestRequestId: "request-id", consumptionOption: "comer_no_local",
      items: [{ menu_item_id: "dish", name: "Peixe", price: 2500, qty: 1 }], total: 2500,
    })).resolves.toBe(42);
  });

  expect(rpc).toHaveBeenCalledExactlyOnceWith("create_restaurant_guest_table_order", expect.objectContaining({
    p_business_id: "restaurant", p_qr_token: "table-token", p_request_id: "request-id", p_total: 2500,
    p_customer_name: "Ana",
  }));
  expect(rpc.mock.calls[0][1]).not.toHaveProperty("p_customer_phone");
});
