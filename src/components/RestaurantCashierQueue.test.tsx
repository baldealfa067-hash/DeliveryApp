import { fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { RestaurantCashierHistory, RestaurantCashierQueue } from "@/components/RestaurantCashierQueue";

const { rpc, creditRows, scopeCreditRows } = vi.hoisted(() => ({
  rpc: vi.fn(), creditRows: vi.fn(), scopeCreditRows: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc,
    from: (table: string) => {
      if (table !== "restaurant_customer_credit") throw new Error(`Unexpected table: ${table}`);
      const chain = {
        select: () => chain, eq: (...args: unknown[]) => { scopeCreditRows(...args); return chain; },
        not: () => chain, order: () => chain, range: () => chain, abortSignal: creditRows,
      };
      return chain;
    },
  },
}));
const row = (number: number, total: number, group: string | null = "bill") => ({
  id: String(number), order_number: number, total, restaurant_group_id: group, table_number: 4,
  consumption_option: "comer_no_local", created_at: "2026-12-03T11:00:00Z",
  customer_name: "Cliente", employee: "Caixa", items: [{ name: "Arroz", qty: 1, price: total }],
});
const rows = [row(1, 3000), row(2, 12000), row(3, 5000), row(4, 9000, null)];
const receipt = {
  receipt_number: 1, recorded_at: "2026-12-03T11:03:00Z", table_number: 4, cashier_name: "Caixa",
  method: "cash", total: 15000, received: 20000,
  orders: rows.slice(0, 2).map((order) => ({ number: order.order_number, items: order.items })),
};

it("charges a selected subset of the account and reuses the request after a network failure", async () => {
  await i18n.changeLanguage("pt");
  vi.stubGlobal("crypto", { randomUUID: vi.fn(() => "1a-a") });
  try {
    let attempts = 0;
    rpc.mockImplementation(async (name) => {
      if (name === "get_restaurant_cashier_queue") return { data: rows, error: null };
      if (++attempts === 1) return { data: null, error: new Error("offline") };
      return { data: receipt, error: null };
    });
    render(<QueryClientProvider client={new QueryClient()}>
      <RestaurantCashierQueue businessId="r" userId="u" businessName="Loja" onDelivery={vi.fn()} />
    </QueryClientProvider>);
    const charge = await screen.findAllByRole("button", { name: "Cobrar" });
    expect(charge).toHaveLength(2);
    fireEvent.click(charge[0]);
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("heading", { name: /20\s?000\sCFA/ })).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Selecionar pedidos" }));
    expect(dialog.getAllByRole("checkbox")).toHaveLength(3);
    fireEvent.click(dialog.getByRole("checkbox", { name: /#3/ }));
    const amount = dialog.getByRole("textbox", { name: "Valor recebido" });
    const confirm = dialog.getByRole("button", { name: "Confirmar pagamento recebido" });
    fireEvent.change(amount, { target: { value: "14000" } });
    expect(confirm).toBeDisabled();
    fireEvent.change(amount, { target: { value: "20000" } });
    expect(dialog.getByText(/Troco/)).toHaveTextContent(/5\s?000\sCFA/);
    fireEvent.click(confirm);
    await waitFor(() => expect(attempts).toBe(1));
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    expect(await screen.findByRole("heading", { name: "Recibo #1" })).toBeVisible();
    const calls = rpc.mock.calls.filter(([name]) => name === "charge_restaurant_cashier_orders");
    expect(calls).toHaveLength(2);
    expect(calls[0][1]).toEqual(calls[1][1]);
    expect(calls[1][1]).toMatchObject({ p_order_ids: ["1", "2"], p_expected_total: 15000, p_received: 20000 });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("opens the stored receipt from the cashier history", async () => {
  await i18n.changeLanguage("pt");
  rpc.mockResolvedValue({ data: [{ ...receipt, order_id: "1" }], error: null });
  render(<QueryClientProvider client={new QueryClient()}>
    <RestaurantCashierHistory businessId="r" businessName="Loja" userId="u" day="2026-12-03" />
  </QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Ver recibo" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByRole("heading", { name: "Recibo #1" })).toBeVisible();
  expect(dialog.getByText("#1 · #2")).toBeVisible();
  expect(dialog.getByText("Obrigado pela compra!")).toBeVisible();
  expect(dialog.getByRole("button", { name: "Imprimir" })).toBeEnabled();
  expect(dialog.getByRole("button", { name: "Baixar PDF" })).toBeEnabled();
});

it("lets the restaurant owner cancel an individual pending order from the account details", async () => {
  await i18n.changeLanguage("pt");
  rpc.mockClear();
  rpc.mockImplementation(async (name) => ({
    data: name === "get_restaurant_cashier_queue" ? [row(43, 1000)] : null, error: null,
  }));
  render(<QueryClientProvider client={new QueryClient()}>
    <RestaurantCashierQueue businessId="r" userId="owner" businessName="Loja" canCancel onDelivery={vi.fn()} />
  </QueryClientProvider>);
  fireEvent.click(await screen.findByText("Ver detalhes"));
  fireEvent.click(screen.getByRole("button", { name: "Anular pedido" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  fireEvent.change(dialog.getByLabelText("Motivo da anulação"), { target: { value: "Pagamento de ontem sem registo" } });
  fireEvent.click(dialog.getByRole("button", { name: "Anular pedido" }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("void_restaurant_order", {
    p_order_id: "43", p_reason: "Pagamento de ontem sem registo", p_refund_confirmed: false,
  }));
  expect(rpc.mock.calls.some(([method]) => method === "charge_restaurant_cashier_orders")).toBe(false);
});

it("moves the full bill out of operational lists after recording credit", async () => {
  await i18n.changeLanguage("pt");
  const onCreditRecorded = vi.fn();
  const client = new QueryClient();
  client.setQueryData(["business-orders", "r", undefined], rows);
  let credited = false;
  rpc.mockImplementation(async (name) => {
    if (name === "record_restaurant_customer_credit") credited = true;
    return { data: name === "get_restaurant_cashier_queue" ? (credited ? rows.slice(3) : rows) : null, error: null };
  });

  render(<QueryClientProvider client={client}>
    <RestaurantCashierQueue businessId="r" userId="u" businessName="Loja" onDelivery={vi.fn()} onCreditRecorded={onCreditRecorded} />
  </QueryClientProvider>);
  fireEvent.click((await screen.findAllByRole("button", { name: "Registar a crédito" }))[0]);
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Nome do cliente"), { target: { value: "Ana" } });
  fireEvent.change(dialog.getByLabelText("Telefone"), { target: { value: "966804992" } });
  fireEvent.click(dialog.getByRole("button", { name: "Confirmar" }));

  await waitFor(() => expect(onCreditRecorded).toHaveBeenCalledOnce());
  expect(client.getQueryData(["business-orders", "r", undefined])).toEqual(rows.slice(3));
  expect(screen.getAllByRole("button", { name: "Registar a crédito" })).toHaveLength(1);
});

it("selects an existing customer by name or phone and records the bill under the same credit account", async () => {
  await i18n.changeLanguage("pt");
  rpc.mockClear();
  rpc.mockImplementation(async (method) => ({
    data: method === "get_restaurant_cashier_queue" ? rows : null, error: null,
  }));
  creditRows.mockResolvedValue({
    data: [
      { customer_name: "Amílcar", customer_phone: "+245 955 111 111", total: 6000, paid_amount: 1000 },
      { customer_name: "Amílcar B.", customer_phone: "+245955111111", total: 2500, paid_amount: 0 },
      { customer_name: "Amílcar", customer_phone: "+245955222222", total: 4500, paid_amount: 0 },
      { customer_name: "Outra pessoa", customer_phone: null, total: 200, paid_amount: 0 },
    ],
    error: null,
  });
  const client = new QueryClient();
  render(<QueryClientProvider client={client}>
    <RestaurantCashierQueue businessId="r" userId="u" businessName="Loja" onDelivery={vi.fn()} />
  </QueryClientProvider>);
  fireEvent.click((await screen.findAllByRole("button", { name: "Registar a crédito" }))[0]);
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(dialog.getByRole("button", { name: "Cliente existente" }));
  const lookup = await dialog.findByRole("searchbox", { name: "Pesquisar por nome ou telefone" });
  fireEvent.change(lookup, { target: { value: "amilcar" } });
  expect(await dialog.findAllByRole("button", { name: /Amílcar/ })).toHaveLength(2);
  expect(dialog.queryByText("Outra pessoa")).not.toBeInTheDocument();
  fireEvent.change(lookup, { target: { value: "955 111 111" } });
  expect(dialog.getAllByRole("button", { name: /Amílcar/ })).toHaveLength(1);
  expect(scopeCreditRows).toHaveBeenCalledWith("business_id", "r");
  expect(dialog.getByRole("button", { name: "Confirmar" })).toBeDisabled();
  fireEvent.click(dialog.getByRole("button", { name: /Amílcar.*955111111/ }));
  expect(dialog.getByText(/^7\s?500\sCFA$/)).toBeVisible();
  expect(dialog.getByText(/^27\s?500\sCFA$/)).toBeVisible();
  expect(rpc.mock.calls.some(([name]) => name === "record_restaurant_customer_credit")).toBe(false);
  fireEvent.click(dialog.getByRole("button", { name: "Confirmar" }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("record_restaurant_customer_credit", expect.objectContaining({
    p_business_id: "r", p_name: "Amílcar", p_phone: "+245955111111", p_total: 20000, p_order_ids: ["1", "2", "3"],
  })));
});
