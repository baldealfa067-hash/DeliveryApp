import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { describe, expect, it, vi } from "vitest";
import { useDeliveryPricing } from "./useDeliveryTariff";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "customer" } }) }));

describe("road delivery pricing", () => {
  it.each([null, { quoteId: "quote", preco: 0, expiresAt: "2026-12-06T12:00:00Z" }, {
    quoteId: "quote", preco: 1000, meters: 1600, expiresAt: new Date(Date.now() + 300_000).toISOString(),
  }])("requires a positive server quote before showing a fee (%j)", async (quote) => {
    rpc.mockReset();
    rpc.mockImplementation(async (name: string) => ({
      data: name === "get_delivery_tariff" ? { pricing_mode: "road" } : quote,
      error: null,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useDeliveryPricing("Bissau", {
      businessId: "restaurant",
      destination: { lat: 11.86, lng: -15.59 },
    }), { wrapper });
    const valid = !!quote?.preco;
    await waitFor(() => expect(result.current.status).toBe(valid ? "success" : "error"));
    expect(result.current.data?.preco).toBe(valid ? 1000 : undefined);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["get_delivery_tariff", "quote_delivery_by_road"]);
  });
});
