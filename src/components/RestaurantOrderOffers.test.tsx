import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { RestaurantOrderOffers } from "./RestaurantOrderOffers";
import type { Order } from "@/hooks/useOrders";

const { rpc } = vi.hoisted(() => ({
  rpc: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc },
}));

const order = {
  id: "order-1",
  order_number: 41,
  business_id: "restaurant",
  source: "manual",
  status: "confirmado",
  payment_status: "pendente",
  payment_method: "cash",
  total: 6000,
  items: [
    { name: "Frango", qty: 2, price: 3000 },
  ],
} as Order;

it.each([false, true])(
  "fecha a janela sem aguardar consultas: wholeOrder=%s",
  async (wholeOrder) => {
    await i18n.changeLanguage("pt");
    rpc.mockClear();
    rpc.mockResolvedValue({ error: null });

    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    let finishRefresh!: () => void;

    const refresh = new Promise<void>((resolve) => {
      finishRefresh = resolve;
    });

    const invalidate = vi
      .spyOn(client, "invalidateQueries")
      .mockReturnValue(refresh);

    const outsideClick = vi.fn();

    render(
      <QueryClientProvider client={client}>
        <button onClick={outsideClick}>Continuar</button>
        <RestaurantOrderOffers
          order={order}
          index={wholeOrder ? undefined : 0}
          wholeOrder={wholeOrder}
        />
      </QueryClientProvider>,
    );

    try {
      fireEvent.click(screen.getByRole("button", {
        name: i18n.t(
          wholeOrder
            ? "restaurantGroup.wholeOrder"
            : "restaurantGroup.markOffer"
        ),
      }));

      const dialog = await screen.findByRole("dialog");

      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "Oferta da casa" },
      });

      fireEvent.click(within(dialog).getByRole("button", {
        name: i18n.t("restaurantGroup.applyOffer"),
      }));

      await waitFor(() => {
        expect(screen.queryByRole("dialog"))
          .not.toBeInTheDocument();
      });

      expect(rpc).toHaveBeenCalledTimes(1);

      expect(rpc).toHaveBeenCalledWith(
        "mark_restaurant_order_offer",
        {
          p_order_id: order.id,
          p_expected_items: order.items,
          p_item_index: wholeOrder ? null : 0,
          p_quantity: wholeOrder ? null : 1,
          p_reason: "Oferta da casa",
        }
      );

      expect(invalidate).toHaveBeenCalledTimes(3);

      await waitFor(() => {
        expect(document.body.style.pointerEvents)
          .not.toBe("none");
      });

      fireEvent.click(screen.getByRole("button", {
        name: "Continuar",
      }));

      expect(outsideClick).toHaveBeenCalledTimes(1);
    } finally {
      finishRefresh();
    }
  }
);
