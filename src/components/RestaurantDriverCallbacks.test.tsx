import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "@/i18n";
import { RestaurantDriverCallbacks } from "./RestaurantDriverCallbacks";

const { rpc, retry } = vi.hoisted(() => ({ rpc: vi.fn(), retry: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "restaurant" } }) }));
vi.mock("@/hooks/useOrders", () => ({
  useReofferDelivery: () => ({ mutate: retry, isPending: false, isError: false }),
}));

const expires = () => new Date(Date.now() + 15_000).toISOString();
const renderPanel = () => {
  const client = new QueryClient();
  const view = render(<QueryClientProvider client={client}>
    <RestaurantDriverCallbacks orderId="order" />
  </QueryClientProvider>);
  return { ...view, client };
};

describe("RestaurantDriverCallbacks", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("pt");
    vi.resetAllMocks();
  });

  it("shows a phone link only after preparing an offer and hides it after acceptance", async () => {
    let accepted = false;
    rpc.mockImplementation(async (name) => {
      const expires_at = expires();
      return { error: null, data: name === "prepare_restaurant_driver_callback"
        ? { phone: "+245955000001", expires_at }
        : accepted ? null : { expired: false, expires_at, drivers: [{ id: "driver", name: "Piloto" }] } };
    });
    const { client } = renderPanel();
    expect(await screen.findByText("Piloto")).toBeVisible();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: i18n.t("driverCallbacks.prepare") }));
    expect(await screen.findByRole("link")).toHaveAttribute("href", "tel:+245955000001");
    expect(rpc).toHaveBeenCalledWith("prepare_restaurant_driver_callback", { p_order_id: "order", p_driver_id: "driver" });
    accepted = true;
    await client.invalidateQueries({ queryKey: ["restaurant-driver-callbacks"] });
    await waitFor(() => expect(screen.queryByRole("link")).not.toBeInTheDocument());
  });

  it("offers a retry without displaying any phone link after expiry", async () => {
    rpc.mockResolvedValue({ error: null, data: { expired: true, expires_at: expires(), drivers: [] } });
    renderPanel();
    expect(await screen.findByText(i18n.t("driverCallbacks.expired"))).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: i18n.t("orderManagement.reoffer") }));
    expect(retry).toHaveBeenCalledWith("order", expect.objectContaining({ onSuccess: expect.any(Function) }));
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
