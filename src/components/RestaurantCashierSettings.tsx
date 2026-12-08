import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

type Settings = Database["public"]["Functions"]["get_restaurant_cashier_settings"]["Returns"][number];

export function useRestaurantCashierSettings(businessId: string, enabled = true) {
  return useQuery({
    queryKey: ["restaurant-cashier-settings", businessId],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_cashier_settings", { p_business_id: businessId }).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

export function RestaurantCashierSettings({ businessId }: { businessId: string }) {
  const { t } = useTranslation();
  const settings = useRestaurantCashierSettings(businessId);
  return <section className="space-y-4 rounded-lg border bg-card p-4">
    <h2 className="font-semibold">{t("cashierOpening.title")}</h2>
    {settings.isError ? <Button onClick={() => void settings.refetch()}>{t("common.tryAgain")}</Button>
      : settings.isSuccess ? <SettingsForm businessId={businessId} current={settings.data} />
        : <p role="status">{t("common.loading")}</p>}
  </section>;
}

function SettingsForm({ businessId, current }: { businessId: string; current: Settings | null }) {
  const { t } = useTranslation();
  const cache = useQueryClient();
  const [mode, setMode] = useState<Settings["mode"]>(current?.mode ?? "opening");
  const [opens, setOpens] = useState(current?.opens_at.slice(0, 5) ?? "08:00");
  const [closes, setCloses] = useState(current?.closes_at.slice(0, 5) ?? "23:00");
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("set_restaurant_cashier_settings", {
        p_business_id: businessId, p_mode: mode, p_opens_at: opens, p_closes_at: closes,
      });
      if (error) throw error;
    },
    onSuccess: () => cache.invalidateQueries({ queryKey: ["restaurant-cashier-settings", businessId] }),
    onError: (error) => toast.error(error.message),
  });

  return <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!save.isPending) save.mutate(); }}>
    <fieldset disabled={save.isPending} className="space-y-3">
      <legend className="sr-only">{t("cashierOpening.title")}</legend>
      {(["schedule", "opening"] as const).map((option) => <label key={option} className="flex items-start gap-3 rounded-lg border p-3">
        <input type="radio" name="cashier-opening" checked={mode === option} onChange={() => setMode(option)} className="mt-1" />
        <span><span className="block font-medium">{t(`cashierOpening.${option}`)}</span>
          <span className="text-sm text-muted-foreground">{t(`cashierOpening.${option}Help`)}</span></span>
      </label>)}
      {mode === "schedule" && <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">{t("cashierOpening.opens")}<Input type="time" required value={opens} onChange={(event) => setOpens(event.target.value)} /></label>
        <label className="space-y-1 text-sm">{t("cashierOpening.closes")}<Input type="time" required value={closes} onChange={(event) => setCloses(event.target.value)} /></label>
      </div>}
    </fieldset>
    {save.isSuccess && <p role="status" className="text-sm">{t("cashierOpening.saved")}</p>}
    <Button disabled={save.isPending || (mode === "schedule" && (!opens || !closes || opens === closes))}>{t("common.save")}</Button>
  </form>;
}
