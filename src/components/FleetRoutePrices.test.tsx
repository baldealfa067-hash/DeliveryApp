import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { FleetRoutePrices } from "./FleetRoutePrices";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

function show() {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <FleetRoutePrices fleetId="f1" userId="u1" />
  </QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
});

it("only lets a fleet manager access the form", async () => {
  rpc.mockResolvedValue({ data: { can_manage: false, routes: [] } });
  show();
  expect(await screen.findByText("fleetRoutes.managerOnly")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "fleetRoutes.save" })).not.toBeInTheDocument();
});

it("saves the selected direction, accepts new neighbourhoods and edits the stored amount", async () => {
  let routes: object[] = [];
  rpc.mockImplementation(async (name, p) => {
    if (name === "list_fleet_route_bairros") return { data: [{ id: "1", name: "Bandim" }, { id: "2", name: "Antula" }] };
    if (name === "list_fleet_shared_route_prices") return { data: { can_manage: true, routes } };
    if (name === "save_fleet_shared_route_price") {
      routes = [{ origin_bairro_id: p.p_origin, destination_bairro_id: p.p_destination, price_cfa: p.p_price, is_active: true }];
    }
    return { data: null };
  });
  show();
  fireEvent.change(await screen.findByLabelText("fleetRoutes.origin"), { target: { value: "1" } });
  fireEvent.change(screen.getByLabelText("fleetRoutes.destination"), { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText("fleetRoutes.price"), { target: { value: "1000" } });
  fireEvent.click(screen.getByRole("button", { name: "fleetRoutes.save" }));
  expect(await screen.findByText("Bandim → Antula")).toBeInTheDocument();
  expect(rpc).toHaveBeenCalledWith("save_fleet_shared_route_price", { p_origin: "1", p_destination: "2", p_price: 1000 });
  fireEvent.change(screen.getByLabelText("fleetRoutes.price"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "fleetRoutes.edit: Bandim → Antula" }));
  expect(screen.getByLabelText("fleetRoutes.price")).toHaveValue("1000");
  fireEvent.click(screen.getByRole("button", { name: "fleetRoutes.pause: Bandim → Antula" }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("set_fleet_shared_route_active", { p_origin: "1", p_destination: "2", p_active: false }));
  await waitFor(() => expect(screen.getByRole("button", { name: "fleetRoutes.save" })).toBeEnabled());
  fireEvent.change(screen.getByLabelText("fleetRoutes.newBairro"), { target: { value: "Bairro Novo" } });
  fireEvent.click(screen.getByRole("button", { name: "fleetRoutes.add" }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("add_fleet_route_bairro", { p_name: "Bairro Novo" }));
});
