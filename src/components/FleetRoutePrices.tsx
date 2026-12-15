import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { formatCFA } from "@/lib/format";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface RoutePrice {
  origin_bairro_id: string;
  destination_bairro_id: string;
  price_cfa: number;
  is_active: boolean;
}
type RouteProgram = { can_manage: boolean; routes: RoutePrice[] };
type PriceChange =
  | { type: "save"; origin: string; destination: string; price: number }
  | { type: "toggle"; origin: string; destination: string; active: boolean }
  | { type: "add"; name: string };

async function request<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  // Regenerate the project types after applying the migration.
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    fn: string, data?: Record<string, unknown>,
  ) => PromiseLike<{ data: T; error: Error | null }>;
  const { data, error } = await rpc(name, args);
  if (error) throw error;
  return data;
}

export function FleetRoutePrices({ fleetId, userId }: { fleetId: string; userId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const routeKey = ["fleet-route-prices", userId, fleetId];
  const bairroKey = ["fleet-route-bairros", userId, fleetId];
  const routes = useQuery({
    queryKey: routeKey,
    queryFn: () => request<RouteProgram>("list_fleet_shared_route_prices"),
  });
  const bairros = useQuery({
    queryKey: bairroKey,
    enabled: !!routes.data?.can_manage,
    queryFn: () => request<Array<{ id: string; name: string }>>("list_fleet_route_bairros"),
  });

  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [price, setPrice] = useState("");
  const [newBairro, setNewBairro] = useState("");
  const mutation = useMutation({
    mutationFn: async (change: PriceChange) => {
      if (change.type === "add") {
        await request("add_fleet_route_bairro", { p_name: change.name });
        return;
      }
      const pair = { p_origin: change.origin, p_destination: change.destination };
      if (change.type === "save") {
        await request("save_fleet_shared_route_price", { ...pair, p_price: change.price });
      } else {
        await request("set_fleet_shared_route_active", { ...pair, p_active: change.active });
      }
    },
    onError: () => toast.error(t("fleetRoutes.failed")),
    onSuccess: async (_data, change) => {
      if (change.type === "add") {
        setNewBairro("");
        await qc.invalidateQueries({ queryKey: bairroKey });
      } else {
        await Promise.all([
          qc.invalidateQueries({ queryKey: routeKey }), qc.invalidateQueries({ queryKey: bairroKey }),
        ]);
      }
      toast.success(t("fleetRoutes.saved"));
    },
  });

  if (routes.isPending || (routes.data?.can_manage && bairros.isPending)) return <p>{t("common.loading")}</p>;
  if (routes.isError || (routes.data?.can_manage && bairros.isError)) return (
    <div role="alert" className="space-y-2">
      <p>{t("fleetRoutes.failed")}</p>
      <Button variant="outline" onClick={() => routes.isError ? routes.refetch() : bairros.refetch()}>
        {t("fleetRoutes.retry")}
      </Button>
    </div>
  );
  if (!routes.data?.can_manage) return <p className="text-sm text-muted-foreground">{t("fleetRoutes.managerOnly")}</p>;

  const validPrice = /^[1-9][0-9]{0,5}$/.test(price);
  const validBairro = newBairro.trim().length >= 2;
  const names = new Map(bairros.data?.map(b => [b.id, b.name]));
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (mutation.isPending || !names.has(origin) || !names.has(destination) || !validPrice) return;
    mutation.mutate({ type: "save", origin, destination, price: Number(price) });
  };
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (mutation.isPending || !validBairro) return;
    mutation.mutate({ type: "add", name: newBairro.trim() });
  };
  const selectBairro = (id: string, value: string, onChange: (v: string) => void, label: string) => (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <select id={id} value={value} onChange={e => onChange(e.target.value)} required
        className="w-full rounded-md border border-input bg-background px-3 min-h-11 text-sm focus-visible:outline-ring">
        <option value="" disabled>{t("fleetRoutes.choose")}</option>
        {bairros.data?.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
    </div>
  );
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-4 pt-5">
          <header className="space-y-1">
            <h2 className="font-semibold">{t("fleetRoutes.title")}</h2>
            <p className="text-sm text-muted-foreground">{t("fleetRoutes.hint")}</p>
          </header>
          <form onSubmit={save} className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2">
              {selectBairro("fleet-route-origin", origin, setOrigin, t("fleetRoutes.origin"))}
              {selectBairro("fleet-route-destination", destination, setDestination, t("fleetRoutes.destination"))}
            </div>
            <div className="space-y-1">
              <Label htmlFor="fleet-route-price">{t("fleetRoutes.price")}</Label>
              <Input id="fleet-route-price" value={price} onChange={e => setPrice(e.target.value)}
                maxLength={6} inputMode="numeric" required />
            </div>
            <Button type="submit" disabled={!origin || !destination || !validPrice || mutation.isPending}>
              {t("fleetRoutes.save")}
            </Button>
          </form>
          <form onSubmit={add} className="space-y-2 border-t pt-3">
            <Label htmlFor="fleet-new-bairro">{t("fleetRoutes.newBairro")}</Label>
            <div className="flex flex-wrap gap-2">
              <Input id="fleet-new-bairro" value={newBairro} onChange={e => setNewBairro(e.target.value)}
                maxLength={60} required className="w-auto min-w-40 flex-1" />
              <Button type="submit" variant="outline" disabled={!validBairro || mutation.isPending}>
                {t("fleetRoutes.add")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-3 pt-5">
          <h3 className="font-semibold">{t("fleetRoutes.savedRoutes")}</h3>
          {!routes.data.routes.length && <p className="text-sm text-muted-foreground">{t("fleetRoutes.empty")}</p>}
          <ul className="divide-y">
            {routes.data.routes.map(r => {
              const description = `${names.get(r.origin_bairro_id) ?? "?"} → ${names.get(r.destination_bairro_id) ?? "?"}`;
              return (
                <li key={`${r.origin_bairro_id}:${r.destination_bairro_id}`} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-semibold">{description}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatCFA(r.price_cfa)} · {t(r.is_active ? "fleetRoutes.active" : "fleetRoutes.paused")}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="sm" aria-label={`${t("fleetRoutes.edit")}: ${description}`}
                      onClick={() => {
                        setOrigin(r.origin_bairro_id);
                        setDestination(r.destination_bairro_id);
                        setPrice(String(r.price_cfa));
                        document.getElementById("fleet-route-price")?.focus();
                      }}>
                      {t("fleetRoutes.edit")}
                    </Button>
                    <Button variant="outline" size="sm" disabled={mutation.isPending}
                      aria-label={`${t(r.is_active ? "fleetRoutes.pause" : "fleetRoutes.resume")}: ${description}`}
                      onClick={() => mutation.mutate({ type: "toggle", origin: r.origin_bairro_id,
                        destination: r.destination_bairro_id, active: !r.is_active })}>
                      {t(r.is_active ? "fleetRoutes.pause" : "fleetRoutes.resume")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
