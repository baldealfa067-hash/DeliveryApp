import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { RestaurantCredit } from "./RestaurantCredit";

const { from, rpc, downloadReceiptPdf } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), downloadReceiptPdf: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from, rpc } }));
vi.mock("@/lib/restaurantPrint", () => ({ itudooUrl: "https://itudoo.com", downloadReceiptPdf }));

const originalScrollIntoView = Element.prototype.scrollIntoView;
beforeEach(async () => {
  await i18n.changeLanguage("pt");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  from.mockReset();
  rpc.mockReset();
  downloadReceiptPdf.mockReset();
});
afterEach(() => {
  Element.prototype.scrollIntoView = originalScrollIntoView;
  vi.unstubAllGlobals();
});

it("regista os produtos e pagamentos anteriores, conserva a referência e gera o comprovativo", async () => {
  const rows: object[] = [];
  from.mockImplementation((table: string) => ({ select: () => ({ eq: () => ({ order: async () => ({
    data: table === "menu_items" ? [
      { id: "plate", name: "Atiéké" },
      { id: "plate-copy", name: "Atiéké" },
      { id: "drink", name: "Água" },
    ] : [...rows], error: null,
  }) }) }) }));
  rpc.mockResolvedValueOnce({ error: { message: "Ligação interrompida" } })
    .mockImplementationOnce(async (_rpcName, args) => {
      const items = args.p_items.map((line: { name: string; quantity: number; unit_price: number }) => ({
        ...line, subtotal: line.quantity * line.unit_price,
      }));
      rows.push({
        id: args.p_id, business_id: args.p_business_id, customer_name: args.p_name, customer_phone: null,
        due_on: null, total: 15000 - args.p_paid_before, paid_amount: 0, is_historical: true, historical_on: null,
        historical_items: items, historical_note: args.p_note, recorded_at: new Date().toISOString(), recorded_by: "owner",
      });
      return { error: null };
    });
  render(<QueryClientProvider client={new QueryClient()}>
    <RestaurantCredit businessId="restaurant" userId="owner" canRecordHistorical />
  </QueryClientProvider>);

  fireEvent.click(screen.getByRole("button", { name: "Registar dívida anterior" }));
  const save = await screen.findByRole("button", { name: "Guardar" });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Nome do cliente"), { target: { value: "  Ana  " } });
  const first = within(screen.getByRole("group", { name: "Produto 1" }));
  const productName = first.getByLabelText("Produto");
  const catalog = first.getByRole("button", { name: "Selecionar produto" });
  expect(productName).not.toHaveAttribute("list");
  fireEvent.click(catalog);
  const search = first.getByRole("combobox", { name: "Pesquisar produtos" });
  await first.findByRole("option", { name: "Água" });
  fireEvent.change(search, { target: { value: "atieke" } });
  const option = first.getByRole("option", { name: "Atiéké" });
  expect(first.queryByRole("option", { name: "Água" })).not.toBeInTheDocument();
  fireEvent.click(option);
  expect(productName).toHaveValue("Atiéké");
  expect(catalog).toHaveAttribute("aria-expanded", "false");
  expect(productName).toHaveFocus();
  fireEvent.change(first.getByLabelText("Quantidade"), { target: { value: "2" } });
  fireEvent.change(first.getByLabelText("Preço unitário (CFA)"), { target: { value: "6000" } });
  fireEvent.click(screen.getByRole("button", { name: "Adicionar produto" }));
  const second = within(screen.getByRole("group", { name: "Produto 2" }));
  fireEvent.change(second.getByLabelText("Produto"), { target: { value: "Sumo" } });
  fireEvent.change(second.getByLabelText("Preço unitário (CFA)"), { target: { value: "3000" } });
  const paidBefore = screen.getByLabelText("Já pago no outro sistema (CFA)");
  fireEvent.change(paidBefore, { target: { value: "15000" } });
  expect(save).toBeDisabled();
  fireEvent.change(paidBefore, { target: { value: "5000" } });
  fireEvent.change(screen.getByLabelText("Nota ou referência (opcional)"), { target: { value: "Gestão Pro #12" } });
  fireEvent.click(save);
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  const customer = await screen.findByText(/^Ana · 10\s000\sCFA$/);
  fireEvent.click(customer);
  expect(await screen.findByText("Dívida anterior")).toBeVisible();
  expect(screen.getByText("Gestão Pro #12")).toBeVisible();
  fireEvent.click(screen.getByText("Produtos consumidos"));
  expect(screen.getByText(/^Atiéké · 2 × 6000\sCFA$/)).toBeVisible();
  expect(screen.getByText(/^Sumo · 1 × 3000\sCFA$/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Descarregar comprovativo" }));
  expect(downloadReceiptPdf).toHaveBeenCalledWith("Detalhe da dívida", expect.objectContaining({
    total: { label: "Saldo em dívida (CFA)", value: "10\u00a0000\u00a0CFA" },
  }), expect.stringMatching(/^itudoo-divida-/));
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenLastCalledWith("record_restaurant_historical_credit", {
    p_id: expect.any(String), p_business_id: "restaurant", p_name: "Ana", p_paid_before: 5000, p_note: "Gestão Pro #12",
    p_items: [{ name: "Atiéké", quantity: 2, unit_price: 6000 }, { name: "Sumo", quantity: 1, unit_price: 3000 }],
  });
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
});

it("reserva o botão de dívidas anteriores ao administrador", async () => {
  from.mockReturnValue({ select: () => ({ eq: () => ({ order: async () => ({ data: [], error: null }) }) }) });
  render(<QueryClientProvider client={new QueryClient()}>
    <RestaurantCredit businessId="restaurant" userId="cashier" />
  </QueryClientProvider>);
  expect(await screen.findByRole("heading", { name: "A crédito" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Registar dívida anterior" })).not.toBeInTheDocument();
});

it("mostra as datas de cada pedido no detalhe e comprovativo da mesma dívida", async () => {
  const rows = [{
    id: "historical", business_id: "restaurant", customer_name: "Ana", customer_phone: null,
    due_on: null, total: 9000, paid_amount: 0, is_historical: true, historical_on: null,
    historical_items: [
      { name: "Sopa", quantity: 1, unit_price: 5000, subtotal: 5000, source_order_number: 1, source_order_at: "2026-05-24T04:41:09" },
      { name: "Água", quantity: 2, unit_price: 500, subtotal: 1000, source_order_number: 1, source_order_at: "2026-05-24T04:41:09" },
      { name: "Sandes", quantity: 1, unit_price: 3000, subtotal: 3000, source_order_number: 2, source_order_at: null },
    ],
    historical_note: null, recorded_at: "2026-12-09T00:00:00Z", recorded_by: "owner",
  }];
  from.mockReturnValue({ select: () => ({ eq: () => ({ order: async () => ({ data: rows, error: null }) }) }) });
  render(<QueryClientProvider client={new QueryClient()}>
    <RestaurantCredit businessId="restaurant" userId="owner" canRecordHistorical />
  </QueryClientProvider>);

  fireEvent.click(await screen.findByText(/^Ana · 9000 CFA$/));
  fireEvent.click(await screen.findByText("Pedidos anteriores"));
  const knownDate = screen.getByText(/^Pedido 1 · .*24\/05\/2026.*04:41$/);
  expect(knownDate).toBeVisible();
  expect(screen.getByText("Pedido 2 · Data não visível")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Descarregar comprovativo" }));
  expect(downloadReceiptPdf).toHaveBeenCalledWith("Detalhe da dívida", expect.objectContaining({
    rows: expect.arrayContaining([
      { label: knownDate.textContent, value: "6000\u00a0CFA" },
      { label: "Pedido 2 · Data não visível", value: "3000\u00a0CFA" },
    ]),
    total: { label: "Saldo em dívida (CFA)", value: "9000\u00a0CFA" },
  }), expect.any(String));
});
