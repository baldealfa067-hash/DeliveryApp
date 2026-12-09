import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { searchKey } from "@/lib/searchKey";

type MenuItem = Pick<Database["public"]["Tables"]["menu_items"]["Row"], "id" | "name" | "preparation_station">;
type Station = MenuItem["preparation_station"];
const stations = ["kitchen", "bar"] as const;

export function RestaurantProductPreparation({ businessId }: { businessId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [stationFilter, setStationFilter] = useState<Station | "all">("all");
  const queryKey = ["restaurant-preparation-routing", businessId];
  const menu = useQuery({
    queryKey,
    queryFn: async () => {
      const items: MenuItem[] = [];
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await supabase.from("menu_items").select("id,name,preparation_station")
          .eq("business_id", businessId).order("name").order("id").range(offset, offset + pageSize - 1);
        if (error) throw error;
        items.push(...data);
        if (data.length < pageSize) return items;
      }
    },
  });
  const save = useMutation({
    mutationFn: async ({ itemId, station }: { itemId: string; station: Station }) => {
      const { error } = await supabase.rpc("set_restaurant_menu_preparation_station", {
        p_business_id: businessId, p_menu_item_id: itemId, p_station: station,
      });
      if (error) throw error;
    },
    onSuccess: async (_, { itemId, station }) => {
      await qc.cancelQueries({ queryKey });
      qc.setQueryData<MenuItem[]>(queryKey, (items) => items?.map((item) =>
        item.id === itemId ? { ...item, preparation_station: station } : item));
      toast.success(t("restaurantProducts.saved"));
      await Promise.all([queryKey, ["restaurant-preparation-items", businessId], ["restaurant-preparation-history", businessId]]
        .map((key) => qc.invalidateQueries({ queryKey: key })));
    },
    onError: (error) => toast.error(error.message),
  });
  const term = searchKey(search);
  const matches = menu.data?.filter((item) => (stationFilter === "all" || item.preparation_station === stationFilter)
    && searchKey(item.name).includes(term)) ?? [];

  return <section className="space-y-3">
    <div>
      <h3 className="font-semibold">{t("restaurantPreparation.routing")}</h3>
      <p className="text-sm text-muted-foreground">{t("restaurantPreparation.routingHint")}</p>
    </div>
    <div className="flex flex-wrap items-end gap-3">
      <Input type="search" className="flex-1 min-w-40" aria-label={t("manualOrder.searchProducts")}
        placeholder={t("manualOrder.searchProducts")} value={search} onChange={(event) => setSearch(event.target.value)} />
      <label className="flex items-center gap-2 text-sm">
        {t("restaurantPreparation.stationFilter")}
        <select className="h-10 rounded-md border bg-background px-2" value={stationFilter}
          onChange={(event) => setStationFilter(event.target.value as Station | "all")}>
          <option value="all">{t("restaurantPos.all")}</option>
          {stations.map((station) => <option key={station} value={station}>{t(`restaurantPreparation.${station}`)}</option>)}
        </select>
      </label>
    </div>
    {menu.isPending && <p role="status">{t("admin.loading")}</p>}
    {menu.isError && <Button type="button" variant="outline" onClick={() => void menu.refetch()}>{t("common.tryAgain")}</Button>}
    {menu.isSuccess && !matches.length && <p className="text-sm text-muted-foreground">{t("restaurantProducts.empty")}</p>}
    {!!matches.length && <ul className="divide-y rounded-xl border bg-card px-4">
      {matches.map((item) => <li key={item.id} className="py-2">
        <label className="flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 break-words font-medium">{item.name}</span>
          <select className="h-10 shrink-0 rounded-md border bg-background px-2"
            aria-label={t("restaurantPreparation.destinationFor", { name: item.name })}
            value={item.preparation_station} disabled={save.isPending}
            onChange={(event) => save.mutate({ itemId: item.id, station: event.target.value as Station })}>
            {stations.map((station) => <option key={station} value={station}>{t(`restaurantPreparation.${station}`)}</option>)}
          </select>
        </label>
      </li>)}
    </ul>}
  </section>;
}
