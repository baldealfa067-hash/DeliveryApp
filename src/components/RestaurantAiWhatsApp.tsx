import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

export function RestaurantAiWhatsApp({ businessId }: { businessId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [code, setCode] = useState<string | null>(null);
  // Public Meta sandbox number. Production can override it with the business number.
  const pilotNumber = import.meta.env.PROD ? "15551711855" : undefined;
  const number = import.meta.env.VITE_ITUDOO_AI_WHATSAPP_NUMBER ?? pilotNumber;
  const configured = typeof number === "string" && /^[1-9]\d{6,14}$/.test(number);
  const key = ["itudoo-ai-whatsapp", businessId];
  const status = useQuery({
    queryKey: key, enabled: configured,
    refetchInterval: (query) => query.state.data?.expires_at ? 4000 : false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("itudoo_ai_whatsapp_status", { p_business_id: businessId });
      if (error) throw error;
      return data?.[0] ?? null;
    },
  });
  const action = useMutation({
    mutationFn: async (kind: "start" | "confirm" | "revoke") => {
      const args = { p_business_id: businessId };
      if (kind === "start") {
        const { data, error } = await supabase.rpc("itudoo_ai_start_whatsapp_pairing", args);
        if (error) throw error;
        setCode(data);
      } else if (kind === "confirm" && status.data?.pending_phone) {
        const { error } = await supabase.rpc("itudoo_ai_confirm_whatsapp_pairing", { ...args, p_expected_phone: status.data.pending_phone });
        if (error) throw error;
        setCode(null);
      } else if (kind === "revoke") {
        const { error } = await supabase.rpc("itudoo_ai_revoke_whatsapp_link", args);
        if (error) throw error;
        setCode(null);
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
  if (!configured) return null;
  const pairing = status.data?.expires_at && Date.parse(status.data.expires_at) > Date.now();
  const linked = status.data?.linked_phone;
  const pending = pairing && status.data?.pending_phone;
  return <section className="space-y-2 rounded-lg border bg-card p-3">
    <h3 className="font-semibold">{t(number === pilotNumber ? "itudooAi.whatsappPilot" : "itudooAi.whatsapp")}</h3>
    {linked && <p className="text-sm">{t("itudooAi.whatsappLinked")} · +{linked}</p>}
    {pending && <p className="text-sm">{t("itudooAi.whatsappConfirm")} · +{pending}</p>}
    <div className="flex flex-wrap gap-2">
      {!pending && <Button type="button" size="sm" variant="outline" disabled={action.isPending || status.isPending}
        onClick={() => action.mutate("start")}>{t("itudooAi.whatsappStart")}</Button>}
      {pairing && code && !pending && <Button asChild size="sm">
        <a href={`https://wa.me/${number}?text=${encodeURIComponent(`LIGAR ${code}`)}`} target="_blank" rel="noopener noreferrer">
          {t("itudooAi.whatsappOpen")}
        </a>
      </Button>}
      {pending && <Button type="button" size="sm" disabled={action.isPending}
        onClick={() => action.mutate("confirm")}>{t("common.confirm")}</Button>}
      {(linked || pairing) && <Button type="button" variant="outline" size="sm" disabled={action.isPending}
        onClick={() => action.mutate("revoke")}>{t("itudooAi.whatsappRevoke")}</Button>}
      {linked && !pairing && <Button asChild variant="outline" size="sm">
        <a href={`https://wa.me/${number}`} target="_blank" rel="noopener noreferrer">{t("itudooAi.whatsappOpen")}</a>
      </Button>}
    </div>
    {pairing && !pending && <p className="text-sm text-muted-foreground">{t("itudooAi.whatsappInstructions")}</p>}
    {(action.isError || status.isError) && <p role="alert" className="text-sm">{t("cashier.loadFailed")}</p>}
  </section>;
}
