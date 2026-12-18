import { AI_BUSINESS_ID } from "../../supabase/functions/_shared/itudoo-ai-scope";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";

export function AdminItudooAi({ userId, restaurants }: { userId: string; restaurants: { id: string; name: string }[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [businessId, setBusinessId] = useState("");
  const [change, setChange] = useState<{ enabled: boolean; limit: string }>();
  const key = ["admin-itudoo-ai-provider", userId, businessId];
  const settings = useQuery({
    queryKey: key, enabled: !!businessId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_itudoo_ai_provider_settings", { p_business_id: businessId });
      if (error) throw error;
      return data[0] ?? null;
    },
  });
  const enabled = change?.enabled ?? settings.data?.enabled ?? false;
  const limit = change?.limit ?? String(settings.data?.daily_request_limit ?? 20);
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("admin_set_itudoo_ai_provider_settings", {
        p_business_id: businessId, p_enabled: enabled, p_daily_limit: Number(limit),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: key });
      setChange(undefined);
      toast.success(t("restaurantOps.saved"));
    },
    onError: () => toast.error(t("adminIntegrations.failed")),
  });
  return <section className="space-y-3 rounded-xl border bg-card p-4">
    <h2 className="font-semibold">iTudoo AI</h2>
    <p className="text-sm text-muted-foreground">{t("itudooAi.providerNote")}</p>
    <label className="block space-y-1 text-sm">{t("admin.shop")}
      <select className="block h-10 w-full rounded-md border bg-background px-2" value={businessId}
        disabled={save.isPending} onChange={(event) => { setBusinessId(event.target.value); setChange(undefined); }}>
        <option value="">{t("adminIntegrations.chooseRestaurant")}</option>
        {restaurants.filter(r=>r.id===AI_BUSINESS_ID).map((restaurant) => <option key={restaurant.id} value={restaurant.id}>{restaurant.name}</option>)}
      </select>
    </label>
    {businessId && settings.isPending && <p role="status">{t("common.loading")}</p>}
    {settings.isError && <p role="alert">{t("cashier.loadFailed")}</p>}
    {settings.data && <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      if (change && !save.isPending) save.mutate();
    }}>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={enabled} onChange={(event) => setChange({ enabled: event.target.checked, limit })} />
        {t("itudooAi.providerAllowed")}
      </label>
      <label className="block space-y-1 text-sm">{t("itudooAi.dailyLimit")}
        <Input required type="number" min="1" max="1000" step="1" value={limit}
          onChange={(event) => setChange({ enabled, limit: event.target.value })} />
      </label>
      <p className="text-sm">{t("itudooAi.requestsToday")} · {settings.data.requests_today}</p>
      <Button disabled={!change || save.isPending}>{t("common.save")}</Button>
    </form>}
  </section>;
}
