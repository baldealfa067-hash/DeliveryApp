import { MessageCircle } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

export function RestaurantAiWhatsApp({ businessId }: { businessId: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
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
    onSuccess: () => status.refetch(),
  });
  if (!configured) return null;
  const pairing = !!status.data?.expires_at && Date.parse(status.data.expires_at) > Date.now();
  const linked = status.data?.linked_phone;
  const pending = pairing && status.data?.pending_phone;
  const awaitingSend = pairing && code && !pending;
  const chatUrl = `https://wa.me/${number}`;
  const pairingUrl = awaitingSend ? `${chatUrl}?text=${encodeURIComponent(`LIGAR ${code}`)}` : null;
  const description = pending ? t("itudooAi.whatsappConfirm")
    : pairingUrl ? t("itudooAi.whatsappInstructions")
    : pairing ? t("itudooAi.whatsappWaiting")
    : linked ? t("itudooAi.whatsappReady")
    : code || pairing ? t("itudooAi.whatsappRestart") : t("itudooAi.whatsappSetup");
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button type="button" variant="outline" className="gap-2">
        <MessageCircle className="h-4 w-4" aria-hidden="true" />
        {t(linked ? "itudooAi.whatsappLinked" : "itudooAi.whatsappConnect")}
      </Button>
    </DialogTrigger>
    <DialogContent className="max-h-[85dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{t(number === pilotNumber ? "itudooAi.whatsappPilot" : "itudooAi.whatsapp")}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      {pairingUrl && <>
        <div className="mx-auto hidden w-fit rounded-xl border bg-white p-2 md:block">
          <QRCodeSVG value={pairingUrl} size={176} marginSize={4} level="M" title={t("itudooAi.whatsappQr")} />
        </div>
        <p className="hidden text-center text-sm text-muted-foreground md:block">{t("itudooAi.whatsappQr")}</p>
      </>}
      {pairingUrl && <p role="status" className="text-center text-sm text-muted-foreground">
        {t("itudooAi.whatsappWaiting")}
      </p>}
      {pending && <p className="text-center text-lg font-semibold">+{pending}</p>}
      {linked && !pairing && <p className="text-center text-lg font-semibold">+{linked}</p>}
      {(action.isError || status.isError) && <div role="alert" className="space-y-2 text-sm">
        <p>{t("cashier.loadFailed")}</p>
        {status.isError && <Button type="button" variant="outline" size="sm" onClick={() => void status.refetch()}>
          {t("common.tryAgain")}
        </Button>}
      </div>}
      <div className="flex flex-wrap justify-center gap-2">
        {pending ? <Button type="button" disabled={action.isPending}
          onClick={() => action.mutate("confirm")}>{t("common.confirm")}</Button>
          : pairingUrl ? <Button asChild>
            <a href={pairingUrl} target="_blank" rel="noopener noreferrer">{t("itudooAi.whatsappOpen")}</a>
          </Button>
          : linked && !pairing ? <Button asChild>
            <a href={chatUrl} target="_blank" rel="noopener noreferrer">{t("itudooAi.whatsappOpen")}</a>
          </Button>
          : <Button type="button" disabled={action.isPending || status.isPending || status.isError}
            onClick={() => action.mutate("start")}>{t(code || pairing ? "itudooAi.whatsappNewCode" : "itudooAi.whatsappStart")}</Button>}
        {pairing && !pending && <Button type="button" variant="outline"
          disabled={status.isFetching || action.isPending} onClick={() => void status.refetch()}>
          {t("itudooAi.whatsappCheck")}
        </Button>}
        {(linked || pairing) && <Button type="button" variant="ghost" disabled={action.isPending}
          onClick={() => action.mutate("revoke")}>{t(linked ? "itudooAi.whatsappRevoke" : "common.cancel")}</Button>}
      </div>
    </DialogContent>
  </Dialog>;
}
