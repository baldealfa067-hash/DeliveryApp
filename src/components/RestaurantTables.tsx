import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";

export function useRestaurantTables(businessId: string | null) {
  return useQuery({
    queryKey: ["restaurant-tables", businessId],
    enabled: !!businessId,
    refetchInterval: 5000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_tables", { p_business_id: businessId! });
      if (error) throw error;
      return data;
    },
  });
}

export function RestaurantTables({ businessId }: { businessId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [value, setValue] = useState("");
  const tables = useRestaurantTables(businessId);
  const tableNumber = Number(value);
  const valid = Number.isInteger(tableNumber) && tableNumber > 0 && tableNumber <= 2147483647;
  const add = useMutation({
    mutationFn: async (number: number) => {
      const { error } = await supabase.from("restaurant_tables").insert({ business_id: businessId, table_number: number });
      if (error) throw error;
    },
    onSuccess: () => {
      setValue("");
      void qc.invalidateQueries({ queryKey: ["restaurant-tables", businessId] });
    },
    onError: (error) => toast.error("code" in error && error.code === "23505" ? t("restaurantTables.duplicate") : error.message),
  });

  return (
    <section className="min-w-0 space-y-4 rounded-xl border bg-card p-3 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-2xl font-semibold">{t("restaurantTables.title")}</h2>
        <form className="flex w-full min-w-0 flex-wrap items-end gap-2 sm:w-auto" onSubmit={(event) => {
          event.preventDefault();
          if (valid && !add.isPending) add.mutate(tableNumber);
        }}>
          <label className="min-w-0 flex-1 space-y-1 text-sm sm:max-w-44">
            <span>{t("manualOrder.tableNumber")}</span>
            <Input inputMode="numeric" maxLength={10} value={value}
              onChange={(event) => setValue(event.target.value.replace(/\D/g, ""))} />
          </label>
          <Button className="min-h-10 max-w-full" disabled={!valid || add.isPending}>{t("restaurantTables.add")}</Button>
        </form>
      </div>
      {tables.isError && <Button variant="outline" onClick={() => void tables.refetch()}>{t("common.tryAgain")}</Button>}
      {tables.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("restaurantTables.empty")}</p>}
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">
        {tables.data?.map((table) => (
          <li key={table.table_number} className="min-w-0 space-y-2 rounded-lg border bg-background p-3 sm:p-4">
            <p className="break-words text-lg font-semibold">{t("manualOrder.table", { number: table.table_number })}</p>
            <p className={cn("inline-flex rounded-full px-2 py-1 text-sm font-medium",
              table.occupied ? "bg-primary/10 text-foreground" : "bg-muted text-foreground")}>
              {t(table.occupied ? "restaurantTables.occupied" : "restaurantTables.free")}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
