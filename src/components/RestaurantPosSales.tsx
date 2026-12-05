import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { formatCFA } from "@/lib/format";

export function RestaurantPosSales({ businessId, userId, businessDay, day, all = false, onDay }: {
  businessId: string;
  userId: string;
  businessDay: string;
  day?: string;
  all?: boolean;
  onDay?: (day: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [month, setMonth] = useState("");
  const [employee, setEmployee] = useState("");
  const [origin, setOrigin] = useState("all");
  const period = month || businessDay.slice(0, 7);
  const from = day ?? `${period}-01`;
  const end = new Date(`${from}T00:00:00Z`);
  if (day) end.setUTCDate(end.getUTCDate() + 1);
  else end.setUTCMonth(end.getUTCMonth() + 1);
  const until = Number.isFinite(end.valueOf()) ? end.toISOString().slice(0, 10) : "";
  const sales = useQuery({
    queryKey: ["restaurant-pos-sales", businessId, userId, from, until, all],
    enabled: !!until,
    refetchInterval: 15000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_pos_sales", {
        p_business_id: businessId, p_from: from, p_until: until, p_all: all,
      });
      if (error) throw error;
      return data;
    },
  });
  const entries = sales.data ?? [];
  const employees = new Map(entries.map((row) => [row.employee_id ?? "unknown", row.employee_name || t("restaurantPos.unassigned")]));
  const rows = entries.filter((row) =>
    (origin === "all" || row.origin === origin) &&
    (!employee || (row.employee_id ?? "unknown") === employee),
  );
  const total = rows.reduce((sum, row) => sum + Number(row.amount), 0);
  const count = rows.reduce((sum, row) => sum + Number(row.order_count), 0);
  const dateFormat = new Intl.DateTimeFormat(i18n.language === "kri" ? "pt" : i18n.language, {
    dateStyle: "medium", timeZone: "UTC",
  });

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <h2 className="font-semibold">{t(day ? "restaurantPos.dailyHistory" : "restaurantPos.monthlyHistory")}</h2>
      <div className="flex flex-wrap items-end gap-3">
        {!day && <label className="space-y-1 text-sm">
          <span>{t("restaurantPos.month")}</span>
          <Input type="month" value={period} max={businessDay.slice(0, 7)}
            onChange={(event) => { setMonth(event.target.value); setEmployee(""); }} />
        </label>}
        {all && <label className="space-y-1 text-sm">
          <span>{t("restaurantPos.employeeName")}</span>
          <select className="block h-10 rounded-md border bg-background px-2" value={employee}
            onChange={(event) => setEmployee(event.target.value)}>
            <option value="">{t("restaurantPos.all")}</option>
            {[...employees].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>}
        <div role="group" aria-label={t("restaurantPos.origin")} className="flex flex-wrap gap-2">
          {["all", "online", "manual"].map((value) => (
            <Button key={value} type="button" size="sm" aria-pressed={origin === value}
              variant={origin === value ? "default" : "outline"} onClick={() => setOrigin(value)}>
              {t(`restaurantPos.${value}`)}
            </Button>
          ))}
        </div>
      </div>
      {sales.isError ? <Button variant="outline" onClick={() => void sales.refetch()}>{t("common.tryAgain")}</Button>
        : sales.isPending ? <p className="text-sm text-muted-foreground" aria-busy="true">{t("common.loading")}</p>
        : <>
          <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2">
            <span className="text-sm font-medium">{t("cashier.saleCount", { count })}</span>
            <strong className="text-xl tabular-nums">{formatCFA(total)}</strong>
          </div>
          {rows.length === 0 && <p className="text-sm text-muted-foreground">{t("restaurantPos.noSales")}</p>}
          <ul className="divide-y">
            {rows.map((row) => (
              <li key={`${row.sold_on}-${row.employee_id}-${row.origin}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <p className="font-medium">{dateFormat.format(new Date(`${row.sold_on}T00:00:00Z`))} · {t(`restaurantPos.${row.origin}`)}</p>
                  <p className="text-muted-foreground">{row.employee_name || t("restaurantPos.unassigned")}</p>
                  {!!row.order_numbers.length && <p className="max-w-lg break-words text-xs text-muted-foreground">
                    {row.order_numbers.map((number) => `#${number}`).join(" · ")}
                  </p>}
                </div>
                <div className="flex items-center gap-2">
                  <span>{t("cashier.saleCount", { count: row.order_count })} · {formatCFA(row.amount)}</span>
                  {onDay && <Button variant="outline" size="sm" onClick={() => onDay(row.sold_on)}>{t("restaurantPos.viewDay")}</Button>}
                </div>
              </li>
            ))}
          </ul>
        </>}
    </section>
  );
}
