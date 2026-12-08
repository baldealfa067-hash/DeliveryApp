import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LoadError } from "@/components/LoadError";
import { useBairros } from "@/hooks/useBairros";
import { supabase } from "@/integrations/supabase/client";

type Scope = { kind: "fleet"; id: string } | { kind: "driver"; id: string; fleetId: string | null };
const neighborhoodKey = (name: string) => name.trim().toLowerCase();

export function DeliveryNeighborhoodCoverage({ scope }: { scope: Scope }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string[] | null>(null);
  const bairros = useBairros();
  const fleetId = scope.kind === "driver" ? scope.fleetId : scope.id;
  const coverage = useQuery({
    queryKey: ["delivery-coverage", scope.kind, scope.id, fleetId],
    queryFn: async () => {
      const [fleet, driver] = await Promise.all([
        fleetId ? supabase.from("fleet_delivery_coverage").select("neighborhoods").eq("fleet_id", fleetId).maybeSingle() : null,
        scope.kind === "driver" ? supabase.from("driver_delivery_coverage")
          .select("neighborhoods").eq("driver_id", scope.id).maybeSingle() : null,
      ]);
      if (fleet?.error) throw fleet.error;
      if (driver?.error) throw driver.error;
      return {
        selected: driver?.data?.neighborhoods ?? fleet?.data?.neighborhoods ?? [],
        inherited: scope.kind === "driver" && !!fleetId && !driver?.data,
      };
    },
  });

  const save = useMutation({
    mutationFn: async (neighborhoods: string[] | null) => {
      const result = scope.kind === "fleet"
        ? await supabase.from("fleet_delivery_coverage").upsert({ fleet_id: scope.id, neighborhoods: neighborhoods ?? [] })
        : neighborhoods === null
          ? await supabase.from("driver_delivery_coverage").delete().eq("driver_id", scope.id)
          : await supabase.from("driver_delivery_coverage").upsert({ driver_id: scope.id, neighborhoods });
      if (result.error) throw result.error;
    },
    onSuccess: async () => {
      await coverage.refetch();
      setDraft(null);
      toast.success(t("deliveryCoverage.saved"));
    },
    onError: () => toast.error(t("fleetDashboard.genericError")),
  });

  if (coverage.isError || bairros.isError) return <LoadError onRetry={() => void Promise.all([coverage.refetch(), bairros.refetch()])} />;
  if (!coverage.data || !bairros.data) return <p role="status">{t("common.loading")}</p>;

  const selected = draft ?? coverage.data.selected;
  const selectedKeys = new Set(selected.map(neighborhoodKey));
  const options = Array.from(new Map([...coverage.data.selected, ...bairros.data].map((name) => [neighborhoodKey(name), name])).values());
  options.sort((a, b) => a.localeCompare(b));

  return <Card>
    <CardContent className="space-y-4 p-4">
      <h2 className="font-semibold">{t("deliveryCoverage.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("deliveryCoverage.description")}</p>
      {coverage.data.inherited && draft === null && <p className="text-sm">{t("deliveryCoverage.inherited")}</p>}
      <fieldset className="grid gap-2 sm:grid-cols-2" disabled={save.isPending}>
        <legend className="sr-only">{t("deliveryCoverage.title")}</legend>
        {options.map((name) => {
          const key = neighborhoodKey(name);
          return <label key={key} className="flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2 text-sm">
            <input type="checkbox" checked={selectedKeys.has(key)} onChange={(event) => {
              setDraft(event.target.checked ? [...selected, name] : selected.filter((zone) => neighborhoodKey(zone) !== key));
            }} />
            {name}
          </label>;
        })}
      </fieldset>
      {selected.length === 0 && <p className="text-sm text-muted-foreground">{t("deliveryCoverage.empty")}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={draft === null || save.isPending} onClick={() => save.mutate(selected)}>{t("common.save")}</Button>
        {scope.kind === "driver" && fleetId && !coverage.data.inherited &&
          <Button type="button" variant="outline" disabled={save.isPending} onClick={() => save.mutate(null)}>{t("deliveryCoverage.useFleet")}</Button>}
      </div>
    </CardContent>
  </Card>;
}
