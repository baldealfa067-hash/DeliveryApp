import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import i18n from "@/i18n";
import RestaurantOnlineDashboard from "./RestaurantOnlineDashboard";
import { AdminRestaurantOnlineAccounts } from "@/components/AdminRestaurantOnlineAccounts";
import { onlineOrderCsv } from "@/lib/restaurantOnlineOrders";

const fake = vi.hoisted(() => ({
  account: { business_name: "Restaurant A", active: true },
  rpc: vi.fn(), invoke: vi.fn(), signInWithPassword: vi.fn(), updateUser: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "online-user", email: "online@example.test" }, loading: false, signOut: vi.fn() }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: fake.rpc, functions: { invoke: fake.invoke }, auth: { signInWithPassword: fake.signInWithPassword, updateUser: fake.updateUser } },
}));
vi.mock("@/lib/passwordBreach", () => ({ isPasswordBreached: async () => false }));
vi.mock("@/components/PanelHeader", () => ({ PanelHeader: () => <header>iTudoo</header> }));

beforeEach(async () => {
  await i18n.changeLanguage("pt");
  fake.account.active = true;
  fake.rpc.mockReset().mockImplementation((name: string) => {
    if (name === "get_my_restaurant_online_account") return { maybeSingle: async () => ({ data: fake.account, error: null }) };
    if (name === "get_my_restaurant_online_orders") return Promise.resolve({ data: [{
      id: "order-one", order_number: 42, status: "novo", consumption_option: "entrega",
      payment_method: "cash", payment_status: "pendente", total: 5000, created_at: "2026-12-16T12:00:00Z",
      items: [{ name: "Frango", qty: 1 }],
    }], error: null });
    return Promise.resolve({ data: [], error: null });
  });
  fake.invoke.mockReset().mockResolvedValue({ data: { ok: true }, error: null });
  fake.signInWithPassword.mockReset().mockResolvedValue({ data: { user: { id: "online-user" } }, error: null });
  fake.updateUser.mockReset().mockResolvedValue({ error: null });
});
afterEach(cleanup);

function open(element = <RestaurantOnlineDashboard />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={["/painel-pedidos-online"]}>
      <Routes><Route path="/painel-pedidos-online" element={element} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>);
}

it("shows the linked restaurant with order actions but no internal management", async () => {
  open();
  expect(await screen.findByText("Restaurant A")).toBeVisible();
  expect(await screen.findByText(/1 × Frango/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: i18n.t("orderManagement.advanceTo.confirmado") }));
  await waitFor(() => expect(fake.rpc).toHaveBeenCalledWith("update_order_status", { p_order_id: "order-one", p_new_status: "confirmado" }));
  expect(screen.queryByRole("button", { name: i18n.t("cashier.tab") })).not.toBeInTheDocument();
});

it("does not load any orders for a suspended account", async () => {
  fake.account.active = false;
  open();
  expect(await screen.findByText(i18n.t("onlineRestaurant.noAccess"))).toBeVisible();
  expect(fake.rpc).not.toHaveBeenCalledWith("get_my_restaurant_online_orders", expect.anything());
});

it("changes the password only after reauthentication of the same account", async () => {
  open();
  fireEvent.click(await screen.findByText(i18n.t("onlineRestaurant.changePassword"), { selector: "summary" }));
  fireEvent.change(screen.getByLabelText(i18n.t("onlineRestaurant.currentPassword")), { target: { value: "Current-fake-2026" } });
  fireEvent.change(screen.getByLabelText(i18n.t("resetPassword.newPassword")), { target: { value: "New-fake-2026" } });
  fireEvent.change(screen.getByLabelText(i18n.t("resetPassword.confirmPassword")), { target: { value: "New-fake-2026" } });
  fireEvent.click(screen.getByRole("button", { name: i18n.t("onlineRestaurant.changePassword") }));
  await waitFor(() => expect(fake.updateUser).toHaveBeenCalledWith({ password: "New-fake-2026" }));
  expect(fake.signInWithPassword).toHaveBeenCalledWith({ email: "online@example.test", password: "Current-fake-2026" });
});

it("creates a separate limited account for a restaurant from the admin screen", async () => {
  open(<AdminRestaurantOnlineAccounts restaurants={[{ id: "restaurant-a", name: "Restaurant A" }]} />);
  const create = screen.getByRole("button", { name: i18n.t("onlineRestaurant.create") });
  expect(create).toBeDisabled();
  fireEvent.change(screen.getByLabelText(i18n.t("onlineRestaurant.restaurant")), { target: { value: "restaurant-a" } });
  fireEvent.change(screen.getByLabelText(i18n.t("auth.email")), { target: { value: "new-account@example.test" } });
  fireEvent.change(screen.getByLabelText(i18n.t("onlineRestaurant.initialPassword")), { target: { value: "Unique-fake-56" } });
  fireEvent.click(create);
  await waitFor(() => expect(fake.invoke).toHaveBeenCalledWith("admin-provision-restaurant-online", {
    body: { businessId: "restaurant-a", email: "new-account@example.test", password: "Unique-fake-56" },
  }));
  await waitFor(() => expect(screen.getByLabelText(i18n.t("onlineRestaurant.initialPassword"))).toHaveValue(""));
});

it("keeps formula-like values inert in the CSV export", () => {
  const csv = onlineOrderCsv(["#","Estado"], [[3, '=1+1'], [4, 'texto;"com aspas"']]);
  expect(csv).toBe('\ufeff"#";"Estado"\r\n"3";"\'=1+1"\r\n"4";"texto;""com aspas"""');
});
