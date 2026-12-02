import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDeliveryTariff, type DeliveryTariff } from "@/hooks/useDeliveryTariff";
import { supabase } from "@/integrations/supabase/client";

function TariffForm({ tariff }: { tariff: DeliveryTariff }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [enabled, setEnabled] = useState(tariff.enabled);
  const [firstKm, setFirstKm] = useState(String(tariff.first_km_cfa));
  const [extraKm, setExtraKm] = useState(String(tariff.extra_km_cfa));
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("set_delivery_tariff", {
        p_enabled: enabled, p_first_km_cfa: Number(firstKm), p_extra_km_cfa: Number(extraKm),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["delivery-tariff"] });
      toast.success(t("deliveryTariff.saved"));
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
      <fieldset className="space-y-3" disabled={save.isPending}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="first-km-cfa">{t("deliveryTariff.firstKm")}</Label>
            <Input id="first-km-cfa" type="number" min={1} max={5000} step={1} required
              value={firstKm} onChange={(event) => setFirstKm(event.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="extra-km-cfa">{t("deliveryTariff.extraKm")}</Label>
            <Input id="extra-km-cfa" type="number" min={0} max={5000} step={1} required
              value={extraKm} onChange={(event) => setExtraKm(event.target.value)} />
          </div>
        </div>
        <Label className="flex items-center gap-2">
          <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          {t("deliveryTariff.enable")}
        </Label>
        <Button type="submit">{t(save.isPending ? "common.saving" : "common.save")}</Button>
      </fieldset>
    </form>
  );
}

export function AdminDeliveryTariff() {
  const { t } = useTranslation();
  const tariff = useDeliveryTariff();
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <h2 className="font-semibold">{t("deliveryTariff.title")}</h2>
        {tariff.data && <TariffForm tariff={tariff.data} />}
        {tariff.isError && <Button type="button" variant="outline" onClick={() => void tariff.refetch()}>{t("common.tryAgain")}</Button>}
      </CardContent>
    </Card>
  );
}
