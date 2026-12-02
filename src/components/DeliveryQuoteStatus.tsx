import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { type useDeliveryPricing } from "@/hooks/useDeliveryTariff";

export function DeliveryQuoteStatus({ pricing }: { pricing: ReturnType<typeof useDeliveryPricing> }) {
  const { t, i18n } = useTranslation();
  const expiresAt = pricing.data?.expiresAt;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  if (pricing.isError) {
    const code = pricing.error?.message;
    const tooFar = code === "route_too_far";
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
        <span className="text-destructive">
          {t(tooFar ? "deliveryTariff.routeTooFar" : code === "quote_rate_limited" ? "deliveryTariff.tooManyQuotes" : "deliveryTariff.routeUnavailable")}
        </span>
        {!tooFar && <Button type="button" variant="outline" size="sm" disabled={pricing.isFetching} onClick={() => void pricing.refetch()}>
          {t("common.tryAgain")}
        </Button>}
      </div>
    );
  }
  if (!pricing.byRoad || !pricing.data || pricing.data.meters == null) return null;
  const km = new Intl.NumberFormat(i18n.language, {
    style: "unit", unit: "kilometer", maximumFractionDigits: 2,
  }).format(pricing.data.meters / 1000);
  const remaining = expiresAt ? Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000)) : 0;
  const countdown = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{t("deliveryTariff.roadDistance", { distance: km })}</p>
      {expiresAt && <p className="text-xs text-muted-foreground">
        {t(remaining > 0 ? "deliveryTariff.expiresIn" : "deliveryTariff.refreshing", { time: countdown })}
      </p>}
      {pricing.priceChanged && (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
          <span>{t("deliveryTariff.priceChanged")}</span>
          <Button type="button" variant="outline" size="sm" onClick={pricing.confirmPrice}>{t("deliveryTariff.acceptPrice")}</Button>
        </div>
      )}
    </div>
  );
}
