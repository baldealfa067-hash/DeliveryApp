import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { RestaurantCheckout } from "@/components/RestaurantCheckout";
import type { Order } from "@/hooks/useOrders";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

const atTable = (number: number, table: number, total: number): Order => ({
  id: String(number), order_number: number, table_number: table, business_id: "restaurant",
  source: "manual", consumption_option: "comer_no_local", status: "confirmado",
  total, items: [], payment_status: "pendente",
} as Order);

it("charges a grouped account directly from confirmed status and shows cash change", async () => {
  await i18n.changeLanguage("pt");
  rpc.mockResolvedValue({ error: null });
  const order = { ...atTable(41, 1, 3000), restaurant_group_id: "bill" };
  const sameBill = { ...atTable(42, 1, 2000), restaurant_group_id: "bill" };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RestaurantCheckout order={order} orders={[order, sameBill, atTable(43, 1, 12000)]}
        onOpenOrder={vi.fn()} />
    </QueryClientProvider>,
  );

  expect(screen.getByRole("button", { name: "#42" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "#43" })).not.toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Imprimir recibo da conta" })).toHaveLength(1);
  expect(screen.queryByRole("textbox", { name: "Valor recebido" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cobrar" }));
  const amount = screen.getByRole("textbox", { name: "Valor recebido" });
  const confirm = screen.getByRole("button", { name: "Confirmar pagamento recebido" });
  fireEvent.change(amount, { target: { value: "4000" } });
  expect(confirm).toBeDisabled();
  fireEvent.change(amount, { target: { value: "10000" } });
  expect(screen.getByText(/Troco/)).toHaveTextContent(/5\s?000\sCFA/);
  fireEvent.click(confirm);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("confirm_restaurant_checkout", {
    p_order_id: "41", p_order_ids: ["41", "42"], p_expected_total: 5000, p_method: "cash", p_received: 10000,
  }));
});

it("regista só o pedido aberto e permite selecionar artigos, sem cobrar a oferta", async () => {
  await i18n.changeLanguage("pt");
  rpc.mockReset();
  const updatedAt = "2026-12-16T20:14:31.123456+00:00";
  // get_business_orders omits updated_at in production.
  const order = { ...atTable(485,2,12500), restaurant_group_id:"bill",
    customer_name: "Ana", customer_phone: "955111999",
    items: [{name:"Água",price:500,qty:1},{name:"Água",price:0,qty:1,complimentary:true},{name:"Atiéké",price:12000,qty:1}] };
  rpc.mockImplementation((method)=>method==="get_restaurant_order_credit_snapshot"
    ? {abortSignal: async()=>({error:null,data:{updated_at:updatedAt,total:order.total,items:order.items}})}
    : Promise.resolve({error:null}));
  const other = { ...atTable(489,2,500), restaurant_group_id:"bill" };
  render(<QueryClientProvider client={new QueryClient()}>
    <RestaurantCheckout order={order} orders={[order,other]} onOpenOrder={vi.fn()} />
  </QueryClientProvider>);
  fireEvent.click(screen.getByRole("button",{name:"Registar crédito ou pagamento parcial"}));
  const dialog=screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("#485");
  fireEvent.change(await screen.findByRole("combobox",{name:"O que vai a crédito?"}),{target:{value:"items"}});
  expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  expect(screen.getByText(/Água × 1 · Oferta/)).toBeVisible();
  const confirm=screen.getByRole("button",{name:"Confirmar"});
  expect(confirm).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox",{name:/Atiéké/}));
  expect(dialog).toHaveTextContent(/Valor recebido\s*500\sCFA/);
  expect(dialog).toHaveTextContent(/Fica em dívida\s*12\s000\sCFA/);
  expect(dialog).toHaveTextContent(/1 a crédito/);
  expect(dialog).toHaveTextContent(/1 a confirmar como pago/);
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByRole("combobox",{name:"Meio de pagamento"}),{target:{value:"cash"}});
  fireEvent.click(confirm);
  await waitFor(()=>expect(rpc).toHaveBeenCalledWith("settle_restaurant_order_with_credit",{
    p_id:expect.any(String),p_business_id:"restaurant",p_order_id:"485",p_expected_updated_at:updatedAt,
    p_total:12500,p_received:500,p_method:"cash",p_name:"Ana",p_phone:"955111999",p_credit_lines:[{item_index:2,quantity:1}],
  }));
});

it("não confirma a dívida sem uma versão atual do pedido", async ()=>{
  await i18n.changeLanguage("pt");
  rpc.mockReset();
  rpc.mockReturnValue({abortSignal:async()=>({error:{code:"PT409"},data:null})});
  const order={...atTable(485,2,12000),customer_name:"Ana",customer_phone:"955111999"};
  render(<QueryClientProvider client={new QueryClient()}>
    <RestaurantCheckout order={order} orders={[order]} onOpenOrder={vi.fn()} />
  </QueryClientProvider>);
  fireEvent.click(screen.getByRole("button",{name:"Registar crédito ou pagamento parcial"}));
  await screen.findByRole("alert");
  expect(screen.getByRole("button",{name:"Confirmar"})).toBeDisabled();
  expect(rpc.mock.calls.map(([method])=>method)).toEqual(["get_restaurant_order_credit_snapshot"]);
});
