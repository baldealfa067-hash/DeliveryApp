import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RestaurantSuppliers } from "@/components/RestaurantOperations";
import i18n from "@/i18n";

const { from, printTicket } = vi.hoisted(() => ({ from: vi.fn(), printTicket: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from } }));
vi.mock("@/lib/restaurantPrint", async (load) => ({ ...await load<typeof import("@/lib/restaurantPrint")>(), printTicket, downloadReceiptPdf: vi.fn() }));

it("shows the outstanding balance and opens the supplier's WhatsApp with the selected receipt", async () => {
  await i18n.changeLanguage("pt");
  const tables: Record<string, unknown[]> = {
    restaurant_suppliers: [{ id: "s", name: "Mercado", phone: "955123456", orange_money_phone: "966123456" }],
    restaurant_purchases: [
      { id: "a", supplier_id: "s", total: 60000, paid_amount: 20000, purchased_on: "2026-12-05" },
      { id: "b", supplier_id: "another", total: 9000, paid_amount: 0, purchased_on: "2026-12-04" },
    ],
    restaurant_supplier_payments: [{
      id: "receipt-a", payment_amount: 20000, payment_method: "orange_money", recorded_at: "2026-12-06T10:00:00Z",
      restaurant_purchases: { supplier_id: "s", purchased_on: "2026-12-05" },
    }],
  };
  const update = vi.fn();
  from.mockImplementation((name: string) => {
    const query = { select: vi.fn(), eq: vi.fn(), gt: vi.fn(), order: vi.fn(), range: vi.fn(), update, single: vi.fn() };
    Object.values(query).forEach((method) => method.mockReturnValue(query));
    const result = Promise.resolve({ data: tables[name], error: null });
    return Object.assign(query, { then: result.then.bind(result) });
  });
  render(<QueryClientProvider client={new QueryClient()}>
    <RestaurantSuppliers businessId="venue" />
  </QueryClientProvider>);
  expect(await screen.findByText(/40\s?000\sCFA/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /Mercado/ }));
  expect(screen.getByText(/966123456/)).toBeVisible();
  fireEvent.click(await screen.findByRole("button", { name: "Ver recibo" }));
  const link = screen.getByRole("link", { name: "Abrir WhatsApp" }) as HTMLAnchorElement;
  const url = new URL(link.href);
  expect(url.pathname).toBe("/245955123456");
  expect(url.searchParams.get("text")).toContain("#receipt-a");
  expect(url.searchParams.get("text")).toMatch(/20\s?000\sCFA/);
  fireEvent.click(screen.getByRole("button", { name: "Imprimir extrato" }));
  expect(printTicket).toHaveBeenCalledWith("Extrato do fornecedor", expect.objectContaining({
    total: expect.objectContaining({ value: expect.stringMatching(/40\s?000\sCFA/) }),
  }));

  fireEvent.click(screen.getByRole("button", { name: "Editar fornecedor" }));
  const editor = within(await screen.findByRole("dialog", { name: "Editar fornecedor" }));
  expect(editor.getByLabelText("Número Orange Money")).toHaveValue("966123456");
  fireEvent.change(editor.getByLabelText("Número Orange Money"), { target: { value: "977123456" } });
  fireEvent.click(editor.getByRole("button", { name: "Guardar" }));
  await waitFor(() => expect(update).toHaveBeenCalledWith({
    name: "Mercado", phone: "955123456", orange_money_phone: "977123456",
  }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});
