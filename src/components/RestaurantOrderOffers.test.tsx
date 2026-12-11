import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { canMarkRestaurantOffers, RestaurantOrderOffers, type RestaurantOfferDraft } from "./RestaurantOrderOffers";
import type { Order } from "@/hooks/useOrders";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

const order = {
  id: "order-1",
  order_number: 41,
  business_id: "restaurant",
  source: "manual",
  status: "confirmado",
  payment_status: "pendente",
  payment_method: "cash",
  total: 6000,
  updated_at: "2026-12-09T18:00:00.000Z",
  items: [{ name: "Frango", qty: 2, price: 3000 }],
} as Order;
const orderKey = ["business-orders", order.business_id, undefined];

function OffersHarness({ snapshot, itemIndex, wholeOrder }: { snapshot: Order; itemIndex?: number; wholeOrder?: boolean }) {
  const [draft, setDraft] = useState<RestaurantOfferDraft | null>(null);
  return <>
    <button onClick={(event) => setDraft({ order: snapshot, itemIndex, wholeOrder, trigger: event.currentTarget })}>Abrir ofertas</button>
    <RestaurantOrderOffers draft={draft} onClose={(opened) => setDraft((current) => current === opened ? null : current)} />
  </>;
}

beforeEach(async () => {
  await i18n.changeLanguage("pt");
  rpc.mockReset();
});

it.each([false, true])("fecha a janela e atualiza o pedido sem aguardar consultas: wholeOrder=%s", async (wholeOrder) => {
  const result = {
    items: [{ ...order.items[0], price: 0, complimentary: true }], total: 0, status: "concluido",
    updated_at: "2026-12-09T18:00:01.000Z",
  };
  rpc.mockResolvedValue({ data: result, error: null });
  const client = new QueryClient();
  client.setQueryData(orderKey, [order]);
  let finishRefresh!: () => void;
  const refresh = new Promise<void>((resolve) => { finishRefresh = resolve; });
  const invalidate = vi.spyOn(client, "invalidateQueries").mockReturnValue(refresh);
  const outsideClick = vi.fn();
  render(<QueryClientProvider client={client}>
    <button onClick={outsideClick}>Continuar</button>
    <OffersHarness snapshot={order} itemIndex={wholeOrder ? undefined : 0} wholeOrder={wholeOrder} />
  </QueryClientProvider>);

  try {
    fireEvent.click(screen.getByRole("button", { name: "Abrir ofertas" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Oferta da casa" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Aplicar oferta" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(rpc).toHaveBeenCalledExactlyOnceWith("mark_restaurant_order_offers", {
      p_order_id: order.id, p_expected_items: order.items,
      p_offers: wholeOrder ? null : [{ item_index: 0, quantity: 1 }], p_reason: "Oferta da casa",
    });
    expect(client.getQueryData(orderKey)).toEqual([{ ...order, ...result }]);
    expect(invalidate).toHaveBeenCalledTimes(3);
    await waitFor(() => expect(document.body.style.pointerEvents).not.toBe("none"));
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(outsideClick).toHaveBeenCalledOnce();
  } finally {
    finishRefresh();
  }
});

it("regista sete linhas do mesmo pedido numa só ação e mantém os outros pedidos da mesa", async () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ name: `Produto ${i + 1}`, qty: 3, price: 500 }));
  const snapshot = { ...order, items, total: 18000, table_number: 5 };
  const otherOrders = Array.from({ length: 9 }, (_, i) => ({ ...order, id: `other-${i}`, table_number: 5 }));
  rpc.mockResolvedValue({ data: {
    items: [...items.slice(0, 7).map((item) => ({ ...item, complimentary: true, price: 0 })), ...items.slice(7)],
    total: 7500, status: "confirmado", updated_at: "2026-12-09T18:00:01.000Z",
  } });
  const client = new QueryClient();
  client.setQueryData(orderKey, [snapshot, ...otherOrders]);
  render(<QueryClientProvider client={client}><OffersHarness snapshot={snapshot} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Abrir ofertas" }));
  const dialog = within(await screen.findByRole("dialog"));
  for (let i = 1; i <= 7; i++) {
    fireEvent.click(dialog.getByRole("checkbox", { name: `3 × Produto ${i}` }));
    fireEvent.change(dialog.getByRole("spinbutton", { name: `Quantidade de oferta de Produto ${i}` }), { target: { value: "3" } });
  }
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: "Oferta da casa" } });
  fireEvent.click(dialog.getByRole("button", { name: "Aplicar oferta" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(rpc).toHaveBeenCalledExactlyOnceWith("mark_restaurant_order_offers", {
    p_order_id: snapshot.id, p_expected_items: items,
    p_offers: Array.from({ length: 7 }, (_, item_index) => ({ item_index, quantity: 3 })),
    p_reason: "Oferta da casa",
  });
  const refreshed = client.getQueryData<Order[]>(orderKey)!;
  expect(refreshed[0].total).toBe(7500);
  expect(refreshed.slice(1)).toEqual(otherOrders);
});

it("fecha uma seleção desatualizada e volta a consultar o pedido", async () => {
  rpc.mockResolvedValue({ data: null, error: { code: "PT409", message: "Os artigos mudaram. Atualiza o pedido." } });
  const client = new QueryClient();
  const refresh = vi.spyOn(client, "invalidateQueries");
  render(<QueryClientProvider client={client}><OffersHarness snapshot={order} itemIndex={0} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Abrir ofertas" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: "Oferta da casa" } });
  fireEvent.click(dialog.getByRole("button", { name: "Aplicar oferta" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(refresh).toHaveBeenCalledWith({ queryKey: ["business-orders", order.business_id] });
});


it("permite ofertas em pedidos online pendentes", () => {
  expect(canMarkRestaurantOffers({
    ...order, source: "app"
  })).toBe(true);
});

it("mantem ofertas em pedidos manuais", () => {
  expect(canMarkRestaurantOffers(order)).toBe(true);
});

it("bloqueia ofertas com pagamento online", () => {
  expect(canMarkRestaurantOffers({
    ...order, source: "app", payment_method: "online"
  })).toBe(false);
});

it("bloqueia ofertas em pedidos concluidos", () => {
  expect(canMarkRestaurantOffers({
    ...order, source: "app", status: "concluido"
  })).toBe(false);
});

it("bloqueia ofertas com comprovativo", () => {
  expect(canMarkRestaurantOffers({
    ...order, source: "app", payment_proof_url: "proof"
  })).toBe(false);
});

it("bloqueia ofertas com pagamento nao pendente", () => {
  expect(canMarkRestaurantOffers({
    ...order, source: "app", payment_status: "pago"
  } as Order)).toBe(false);
});
