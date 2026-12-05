import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

const pageSize = 30;

export function RestaurantOfferHistory({ businessId, userId }: { businessId: string; userId: string }) {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState(0);
  const offers = useQuery({
    queryKey: ["restaurant-offer-history", businessId, userId, page],
    queryFn: async () => {
      const start = page * pageSize;
      const { data, error } = await supabase.from("restaurant_manual_offer_history")
        .select("id,order_number,item_name,quantity,reason,operator_name,recorded_at")
        .eq("business_id", businessId)
        .order("recorded_at", { ascending: false }).order("id", { ascending: false })
        .range(start, start + pageSize);
      if (error) throw error;
      return data;
    },
  });

  return (
    <section className="space-y-4 rounded-xl border bg-card p-4">
      <h2 className="text-xl font-semibold">{t("restaurantPos.offerHistory")}</h2>
      {offers.isPending && <p role="status">{t("admin.loading")}</p>}
      {offers.isError && <Button variant="outline" onClick={() => void offers.refetch()}>{t("common.tryAgain")}</Button>}
      {offers.data?.length === 0 && <p className="text-muted-foreground">{t("restaurantPos.noOffers")}</p>}
      <ul className="divide-y">
        {offers.data?.slice(0, pageSize).map((offer) => (
          <li key={offer.id} className="space-y-1 py-3">
            <p className="font-medium">#{offer.order_number} · {offer.quantity} × {offer.item_name}</p>
            <p className="break-words text-sm">{offer.reason}</p>
            <p className="text-xs text-muted-foreground">
              {offer.operator_name && `${offer.operator_name} · `}
              {new Date(offer.recorded_at).toLocaleString(i18n.language === "kri" ? "pt" : i18n.language, { timeZone: "Africa/Bissau" })}
            </p>
          </li>
        ))}
      </ul>
      {(page > 0 || (offers.data?.length ?? 0) > pageSize) && <div className="flex justify-between gap-2">
        <Button variant="outline" disabled={page === 0 || offers.isPending}
          onClick={() => setPage(page - 1)}>{t("restaurantPos.previousOffers")}</Button>
        <Button variant="outline" disabled={(offers.data?.length ?? 0) <= pageSize}
          onClick={() => setPage(page + 1)}>{t("restaurantPos.nextOffers")}</Button>
      </div>}
    </section>
  );
}
