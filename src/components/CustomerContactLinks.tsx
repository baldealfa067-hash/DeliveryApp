import { MessageCircle, Phone } from "lucide-react";
import { useTranslation } from "react-i18next";
import { whatsappNumber } from "@/lib/whatsapp";

export function CustomerContactLinks({ phone }: { phone: string }) {
  const { t } = useTranslation();
  const number = whatsappNumber(phone);
  const compact = phone.trim().replace(/[\s().-]/g, "");
  const dial = number ? `+${number}` : /^\+?\d{7,15}$/.test(compact) ? compact : null;

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {number ? (
        <a href={`https://wa.me/${number}`} target="_blank" rel="noopener noreferrer"
          className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-lg bg-success-soft px-3 text-sm font-semibold text-success-foreground">
          <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{t("common.whatsapp")} · {phone}</span>
        </a>
      ) : <span className="break-all text-sm font-medium">{phone}</span>}
      {dial && (
        <a href={`tel:${dial}`}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border bg-card px-3 text-sm font-medium">
          <Phone className="h-4 w-4" aria-hidden="true" />
          {t("common.call")}
        </a>
      )}
    </div>
  );
}
