import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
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
    <section className="space-y-4 rounded-xl border bg-card p-4">
      <h2 className="text-xl font-semibold">{t("restaurantTables.title")}</h2>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        if (valid && !add.isPending) add.mutate(tableNumber);
      }}>
        <label className="space-y-1 text-sm">
          <span>{t("manualOrder.tableNumber")}</span>
          <Input inputMode="numeric" maxLength={10} value={value}
            onChange={(event) => setValue(event.target.value.replace(/\D/g, ""))} />
        </label>
        <Button disabled={!valid || add.isPending}>{t("restaurantTables.add")}</Button>
      </form>
      {tables.isError && <Button variant="outline" onClick={() => void tables.refetch()}>{t("common.tryAgain")}</Button>}
      {tables.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("restaurantTables.empty")}</p>}
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {tables.data?.map((table) => (
          <li key={table.table_number} className="rounded-lg border p-3">
            <p className="font-medium">{t("manualOrder.table", { number: table.table_number })}</p>
            <p className="text-sm text-muted-foreground">{t(table.occupied ? "restaurantTables.occupied" : "restaurantTables.free")}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
