/**
 * Pedido manual com entrega (2026-09-27): o bairro é ESCOLHIDO de uma lista,
 * nunca escrito. Texto livre gravou "cupilum" no pedido #12 — sem frota, sem
 * taxa, parado para sempre.
 *
 * O servidor recusa na mesma (`scripts/pedido-manual-bairro-test.mjs`); aqui
 * fixa-se o que o ecrã faz:
 *  1. não há campo de texto para o bairro — há uma lista;
 *  2. "Lançar e procurar motorista" fica desligado até haver bairro COM frota;
 *  3. escolhido o bairro, a taxa da frota aparece e o total é comida + taxa.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "@/i18n";
import { ManualOrderDialog } from "./ManualOrderDialog";
import { RestaurantPosQueue } from "./RestaurantPosQueue";
import { readPosQueue } from "@/lib/restaurantPosQueue";

const rpc = vi.fn();
const configurePickup = vi.fn();
const menu = [
  { id: "m1", name: "Caldo de Mancarra", price: 3500, category_id: "food", is_orderable: true, track_stock: false, stock_qty: null },
  { id: "m2", name: "Água", price: 500, category_id: "drinks", is_orderable: true, track_stock: false, stock_qty: null },
];

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    from: (table: string) => ({
      select: () => ({ eq: () => ({
        order: table === "menu_categories"
          ? () => ({ order: async () => ({ data: [{ id: "food", name: "Pratos" }, { id: "drinks", name: "Bebidas" }], error: null }) })
          : async () => ({ data: menu, error: null }),
      }) }),
    }),
  },
}));
vi.mock("@/hooks/useBairros", () => ({
  useBairros: () => ({ data: ["Bairro Militar", "Cupelum"] }),
}));
// A mesma função do checkout: get_delivery_price. "Cupelum" sem frota.
vi.mock("@/hooks/useFleet", () => ({
  useDeliveryPrice: (bairro: string | null) => ({
    isLoading: false,
    data: bairro === "Bairro Militar" ? { fleet_id: "f1", fleet_name: "Frota", preco: 1500 } : null,
  }),
}));

vi.mock("@/components/DeliveryLocationMap", () => ({
  default: ({ onSelect }: { onSelect: (point: { lat: number; lng: number; accuracy: number }) => void }) => (
    <button onClick={() => onSelect({ lat: 11.86, lng: -15.59, accuracy: 0 })}>Marcar destino</button>
  ),
}));

const desenhar = (pickupConfigured: boolean) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ManualOrderDialog businessId="b1" pickupConfigured={pickupConfigured} onConfigurePickup={configurePickup} />
    </QueryClientProvider>,
  );

// O Select do Radix usa APIs de ponteiro que o jsdom não tem.
beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

const abrirComEntrega = async (pickupConfigured = true) => {
  desenhar(pickupConfigured);
  fireEvent.click(screen.getByRole("button", { name: /Lançar pedido manual/ }));
  const d = await screen.findByRole("dialog");
  await within(d).findByText("Caldo de Mancarra");
  // + do único artigo (o − está desligado com 0)
  const mais = within(d).getAllByRole("button").filter((b) => b.querySelector("svg.lucide-plus"));
  fireEvent.click(mais[0]);
  fireEvent.click(within(d).getByRole("button", { name: "Entrega" }));
  return d;
};
const escolher = async (d: HTMLElement, bairro: string) => {
  fireEvent.keyDown(within(d).getByRole("combobox", { name: /bairro/i }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: bairro }));
};
const despachar = (d: HTMLElement) => within(d).getByRole("button", { name: /Lançar e procurar motorista/ });

describe("ManualOrderDialog — bairro da lista", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("pt");
    rpc.mockReset();
    rpc.mockImplementation(async (name) => ({ data: name === "get_business_orders" ? []
      : name === "get_restaurant_tables" ? [{ table_number: 1, occupied: false }, { table_number: 5, occupied: false }]
      : "novo-id", error: null }));
  });

  it("lança um pedido no catálogo sem perder as quantidades ao mudar de categoria", async () => {
    render(<QueryClientProvider client={new QueryClient()}>
      <ManualOrderDialog businessId="b1" pickupConfigured embedded />
    </QueryClientProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Bebidas" }));
    expect(screen.queryByText("Caldo de Mancarra")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+ Água" }));
    fireEvent.click(screen.getByRole("button", { name: "Pratos" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Caldo de Mancarra" }));
    const increase = screen.getByRole("button", { name: "Aumentar Água no pedido" });
    expect(increase).toBeVisible();
    fireEvent.click(increase);
    fireEvent.click(increase);
    fireEvent.click(screen.getByRole("button", { name: "Diminuir Água no pedido" }));
    fireEvent.change(await screen.findByRole("combobox", { name: "Número da mesa" }), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Lançar pedido" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("create_manual_order", expect.objectContaining({
      p_items: [
        { menu_item_id: "m2", qty: 2, complimentary: false },
        { menu_item_id: "m1", qty: 1, complimentary: false },
      ],
    })));
  });

  it("guarda um pedido sem ligação e reenvia a mesma referência ao reconectar", async () => {
    const scope = { businessId: "b1", operatorId: "cashier-test" };
    const onCreated = vi.fn();
    const submit = vi.fn().mockResolvedValueOnce({ data: null, error: { message: "Connection reset" }, status: 0 })
      .mockResolvedValueOnce({ data: "pedido-sincronizado", error: null, status: 200 });
    const manualRpc = rpc.getMockImplementation()!;
    rpc.mockImplementation((name, ...args) => name === "submit_restaurant_pos_order"
      ? { abortSignal: () => submit(...args) }
      : manualRpc(name, ...args));
    const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const setConnection = (open: boolean) => act(() => {
      connection.mockReturnValue(open);
      onlineManager.setOnline(open);
      window.dispatchEvent(new Event(open ? "online" : "offline"));
    });
    localStorage.clear();
    try {
      render(<QueryClientProvider client={new QueryClient()}>
        <ManualOrderDialog businessId={scope.businessId} offlineOperatorId={scope.operatorId}
          pickupConfigured embedded onCreated={onCreated} />
        <RestaurantPosQueue {...scope} />
      </QueryClientProvider>);
      fireEvent.click(await screen.findByRole("button", { name: "+ Água" }));
      await screen.findByRole("option", { name: "Mesa 5 · Livre" });
      fireEvent.change(screen.getByRole("combobox", { name: "Número da mesa" }), { target: { value: "5" } });
      setConnection(false);
      expect(screen.getByRole("button", { name: "Lançar e receber" })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Guardar pedido" }));
      await screen.findByText("A aguardar envio");
      const [saved] = readPosQueue(scope);
      expect(saved.args).toMatchObject({
        p_table_number: 5,
        p_items: [{ menu_item_id: "m2", qty: 1, complimentary: false }],
      });
      expect(readPosQueue({ ...scope, operatorId: "outro" })).toHaveLength(0);
      expect(submit).not.toHaveBeenCalled();
      expect(onCreated).not.toHaveBeenCalled();

      setConnection(true);
      await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
      expect(readPosQueue(scope)).toHaveLength(1);
      setConnection(false);
      setConnection(true);
      await waitFor(() => expect(readPosQueue(scope)).toHaveLength(0));
      expect(submit.mock.calls).toEqual([[saved.args], [saved.args]]);
    } finally {
      setConnection(true);
      connection.mockRestore();
      localStorage.clear();
    }
  });

  it("pesquisa sem acentos e mantém os artigos selecionados ao filtrar", async () => {
    desenhar(true);
    fireEvent.click(screen.getByRole("button", { name: /Lançar pedido manual/ }));
    const dialog = within(await screen.findByRole("dialog"));
    await dialog.findByText("Caldo de Mancarra");
    const search = dialog.getByRole("searchbox", { name: "Pesquisar produtos" });
    fireEvent.change(search, { target: { value: "  AGUA " } });
    expect(dialog.getByText("Água")).toBeVisible();
    expect(dialog.queryByText("Caldo de Mancarra")).toBeNull();
    const add = dialog.getAllByRole("button").find((button) => button.querySelector("svg.lucide-plus"))!;
    fireEvent.click(add);

    fireEvent.change(search, { target: { value: "sem resultado" } });
    expect(dialog.getByText("Nenhum produto encontrado.")).toBeVisible();
    fireEvent.change(await dialog.findByRole("combobox", { name: "Número da mesa" }), { target: { value: "1" } });
    fireEvent.click(dialog.getByRole("button", { name: "Lançar pedido" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("create_manual_order", expect.objectContaining({
      p_items: [{ menu_item_id: "m2", qty: 1, complimentary: false }],
    })));
  });

  it("exige uma mesa e separa as unidades cobradas das unidades de oferta", async () => {
    desenhar(true);
    fireEvent.click(screen.getByRole("button", { name: /Lançar pedido manual/ }));
    const d = within(await screen.findByRole("dialog"));
    await d.findByText("Caldo de Mancarra");
    const add = d.getAllByRole("button").find((b) => b.querySelector("svg.lucide-plus"))!;
    fireEvent.click(add);
    fireEvent.click(add);
    const launch = d.getByRole("button", { name: "Lançar pedido" });
    expect(launch).toBeDisabled();
    fireEvent.change(await d.findByRole("combobox", { name: "Número da mesa" }), { target: { value: "5" } });
    fireEvent.click(d.getByRole("button", { name: "Aplicar oferta" }));
    const confirmOffer = d.getByRole("button", { name: "Confirmar" });
    expect(confirmOffer).toBeDisabled();
    fireEvent.change(d.getByLabelText("Motivo da oferta"), { target: { value: "Oferta da casa" } });
    fireEvent.click(confirmOffer);
    fireEvent.click(launch);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("create_manual_order", expect.objectContaining({
      p_table_number: 5,
      p_items: [
        expect.objectContaining({ qty: 1, complimentary: false }),
        expect.objectContaining({ qty: 1, complimentary: true, offer_reason: "Oferta da casa" }),
      ],
    })));
  });

  it("aceita lançar sem mesa quando o caixa escolhe a espera", async () => {
    desenhar(true);
    fireEvent.click(screen.getByRole("button", { name: /Lançar pedido manual/ }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(await dialog.findByRole("button", { name: "+ Água" }));
    await dialog.findByRole("option", { name: "Mesa 5 · Livre" });
    fireEvent.change(dialog.getByRole("combobox", { name: "Número da mesa" }), { target: { value: "waiting" } });
    fireEvent.click(dialog.getByRole("button", { name: "Lançar pedido" }));
    await waitFor(() => {
      const request = rpc.mock.calls.find(([method]) => method === "create_manual_order")?.[1];
      expect(request).toMatchObject({ p_consumption_option: "comer_no_local" });
      expect(request).not.toHaveProperty("p_table_number");
    });
  });

  it("não tem campo de texto para o bairro: é uma lista", async () => {
    const d = await abrirComEntrega();
    expect(within(d).queryByPlaceholderText(/Bairro/i)).toBeNull();
    expect(within(d).getByRole("combobox", { name: /bairro/i })).toBeTruthy();
  });

  it("sem bairro escolhido não deixa despachar", async () => {
    const d = await abrirComEntrega();
    expect(despachar(d)).toBeDisabled();
  });

  it("bairro sem frota: avisa e continua sem deixar despachar", async () => {
    const d = await abrirComEntrega();
    await escolher(d, "Cupelum");
    expect(within(d).getByText(/Nenhuma frota entrega em Cupelum/)).toBeTruthy();
    expect(despachar(d)).toBeDisabled();
  });

  it("bloqueia entregas quando o restaurante não tem ponto de recolha", async () => {
    const d = await abrirComEntrega(false);
    await escolher(d, "Bairro Militar");
    expect(within(d).getByText(/Configura o ponto de recolha/)).toBeVisible();
    fireEvent.click(within(d).getByRole("button", { name: "Configurar ponto de recolha" }));
    expect(configurePickup).toHaveBeenCalled();
    expect(despachar(d)).toBeDisabled();
  });

  it("bairro com frota: mostra a taxa, soma ao total e envia o bairro escolhido", async () => {
    const d = await abrirComEntrega();
    await escolher(d, "Bairro Militar");
    expect(within(d).getByText("Taxa de entrega")).toBeTruthy();
    expect(within(d).getByText("Total a pagar")).toBeTruthy();
    // 3500 de comida + 1500 da frota
    expect(within(d).getAllByText((_, el) => el?.textContent?.replace(/\s/g, "") === "5000CFA").length).toBeGreaterThan(0);
    expect(despachar(d)).toBeDisabled();
    fireEvent.click(await within(d).findByRole("button", { name: "Marcar destino" }));
    expect(despachar(d)).not.toBeDisabled();

    fireEvent.click(despachar(d));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("create_manual_order", expect.any(Object)));
    const args = rpc.mock.calls.find(([method]) => method === "create_manual_order")?.[1];
    expect(args).toMatchObject({ p_consumption_option: "entrega", p_bairro: "Bairro Militar", p_concluir: false, p_customer_lat: 11.86, p_customer_lng: -15.59 });
    // o preço nunca sai do ecrã: quem o resolve é o servidor
    expect(args).not.toHaveProperty("p_delivery_fee");
  });
});
