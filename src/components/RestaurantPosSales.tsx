import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { printTicket } from "@/lib/restaurantPrint";
import { useRestaurantPrint } from "@/components/RestaurantPrintContext";
import { toast } from "sonner";
import { useState } from "react";
import { getRestaurantHistoryEnd, useRestaurantPosSales } from "@/hooks/useBusinessSales";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCFA } from "@/lib/format";

export function RestaurantPosSales({ businessId, userId, businessDay, day, all = false, onDay, printOnly = false }: {
  businessId: string;
  userId: string;
  businessDay: string;
  day?: string;
  all?: boolean;
  onDay?: (day: string) => void;
  printOnly?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { business } = useRestaurantPrint();
  const [mode, setMode] = useState("month");
  const [start, setStart] = useState(businessDay);
  const [finish, setFinish] = useState(businessDay);
  const [month, setMonth] = useState("");
  const [startAt, setStartAt] = useState(`${businessDay}T08:00`);
  const [endAt, setEndAt] = useState(`${getRestaurantHistoryEnd(businessDay, "day")}T08:00`);
  const hourly = all && !day && mode === "hours";
  const startTime = Date.parse(`${startAt}Z`);
  const endTime = Date.parse(`${endAt}Z`);
  const invalidHours = hourly && !(endTime > startTime && endTime - startTime <= 31 * 86400000);
  const [employee, setEmployee] = useState("");
  const [origin, setOrigin] = useState("all");
  const period = month || businessDay.slice(0, 7);
  const from = day ?? (mode === "month" ? `${period}-01` : start);
  const through = !day && mode === "range" ? finish : undefined;
  const badRange = !!through && (through < from || Date.parse(through) - Date.parse(from) >= 31 * 86400000);
  const unit = day || mode !== "month" ? "day" : "month";
  const until = getRestaurantHistoryEnd(from, unit, through);
  const sales = useRestaurantPosSales(businessId, userId, from, unit, all, through, !hourly);
  const hourlySales = useQuery({
    queryKey: ["restaurant-pos-sales", businessId, userId, "hours", startAt, endAt],
    enabled: hourly && !invalidHours,
    refetchInterval: 15000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_pos_sales_window", {
        p_business_id: businessId,
        p_start_at: new Date(startTime).toISOString(),
        p_end_at: new Date(endTime).toISOString(),
      });
      if (error) throw error;
      return data;
    },
  });
  const activeSales = hourly ? hourlySales : sales;
  const credit = useQuery({
    queryKey: ["restaurant-pos-sales", businessId, userId, "credit", from, until, all],
    enabled: !hourly && origin !== "online" && !employee && !badRange && !!until && until > from,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_credit_sales_total", {
        p_business_id: businessId, p_from: from, p_until: until, p_all: all,
      });
      if (error) throw error;
      return data[0] ?? null;
    },
  });
  const creditTotals = hourly ? hourlySales.data?.credit : credit.data;
  const creditSummary = origin !== "online" && !employee && creditTotals && creditTotals.sold > 0
    ? [`${t("restaurantOps.credit")} · ${formatCFA(creditTotals.sold)}`,
       `${t("restaurantCompact.receivable")} · ${formatCFA(creditTotals.sold - creditTotals.received)}`] : [];
  const entries = (hourly ? hourlySales.data?.rows : sales.data) ?? [];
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

  const timeFormat = new Intl.DateTimeFormat(i18n.language === "kri" ? "pt" : i18n.language, {
    dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Bissau",
  });
  const rowDate = (row: (typeof entries)[number]) => "sold_at" in row && typeof row.sold_at === "string"
    ? timeFormat.format(new Date(row.sold_at))
    : dateFormat.format(new Date(`${row.sold_on}T00:00:00Z`));

  const print = () => {
    const periodLabel = hourly ? `${timeFormat.format(startTime)} — ${timeFormat.format(endTime)} · ${t("restaurantOps.bissauTime")}` : through ? `${from} — ${through}` : day || mode !== "month" ? from : period;
    try {
      printTicket(t("restaurantCompact.sales"), {
        business,
        meta: [periodLabel],
        rows: rows.map((row) => ({
          label: `${rowDate(row)} · ${t(`restaurantPos.${row.origin}`)}`,
          value: formatCFA(row.amount),
          detail: [
            row.employee_name || t("restaurantPos.unassigned"),
            t("cashier.saleCount", { count: row.order_count }),
            row.order_numbers.map((number) => `#${number}`).join(" · "),
          ].filter(Boolean).join(" · "),
        })),
        total: { label: t("cashier.saleCount", { count }), value: formatCFA(total) },
        payment: creditSummary.map((label) => ({ label })),
      });
    } catch {
      toast.error(t("orderPrint.failed"));
    }
  };

  const printButton = (
    <Button type="button" size="sm" variant="outline" disabled={activeSales.isPending || activeSales.isError || invalidHours || (!rows.length && !creditSummary.length)}
      onClick={print}>
      {t(printOnly ? "restaurantCompact.printDailySales" : "restaurantCompact.printSales")}
    </Button>
  );

  if (printOnly) return printButton;

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <h2 className="font-semibold">{t("restaurantCompact.sales")}</h2>
      <div className="flex flex-wrap items-end gap-3">
        {!day && <label className="space-y-1 text-sm">
          {t("restaurantCompact.period")}
          <select className="block h-10 rounded-md border bg-background px-2" value={mode} onChange={(e) => { setMode(e.target.value); setEmployee(""); }}>
            <option value="day">{t("cashier.day")}</option>
            <option value="month">{t("restaurantPos.month")}</option>
            <option value="range">{t("restaurantCompact.range")}</option>
            {all && <option value="hours">{t("restaurantCompact.hours")}</option>}
          </select>
        </label>}
        {!day && !hourly && mode !== "month" && <label className="space-y-1 text-sm">{t("cashier.day")}
          <Input type="date" value={start} max={businessDay} onChange={(e) => setStart(e.target.value || businessDay)} />
        </label>}
        {!day && mode === "range" && <label className="space-y-1 text-sm">{t("restaurantCompact.through")}
          <Input type="date" value={finish} min={start} max={businessDay} onChange={(e) => setFinish(e.target.value || start)} />
        </label>}
        {!day && mode === "month" && <label className="space-y-1 text-sm">
          <span>{t("restaurantPos.month")}</span>
          <Input type="month" value={period} max={businessDay.slice(0, 7)}
            onChange={(event) => { setMonth(event.target.value); setEmployee(""); }} />
        </label>}
        {hourly && <>
          <label className="space-y-1 text-sm">{t("restaurantOps.financeFrom")}
            <Input type="datetime-local" value={startAt} onChange={(e) => { setStartAt(e.target.value); setEmployee(""); }} />
          </label>
          <label className="space-y-1 text-sm">{t("restaurantOps.financeUntil")}
            <Input type="datetime-local" value={endAt} onChange={(e) => { setEndAt(e.target.value); setEmployee(""); }} />
          </label>
          <span className="text-sm text-muted-foreground">{t("restaurantOps.bissauTime")}</span>
        </>}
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
      {invalidHours ? <p role="alert" className="text-sm">{t("restaurantCompact.hoursError")}</p>
        : badRange ? <p role="alert" className="text-sm">{t("restaurantCompact.rangeError")}</p> : activeSales.isError ? <Button variant="outline" onClick={() => void activeSales.refetch()}>{t("common.tryAgain")}</Button>
        : activeSales.isPending ? <p className="text-sm text-muted-foreground" aria-busy="true">{t("common.loading")}</p>
        : <>
          <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2">
            <span className="text-sm font-medium">{t("cashier.saleCount", { count })}</span>
            <strong className="text-xl tabular-nums">{formatCFA(total)}</strong>
          </div>
          {!!creditSummary.length && <p className="text-sm">{creditSummary.join(" · ")}</p>}
          {!hourly && origin !== "online" && !employee && credit.isError && <p role="alert" className="text-sm">{t("cashier.loadFailed")}</p>}
          {printButton}
          {rows.length === 0 && <p className="text-sm text-muted-foreground">{t("restaurantPos.noSales")}</p>}
          <ul className="divide-y">
            {rows.map((row, index) => (
              <li key={hourly ? index : `${row.sold_on}-${row.employee_id}-${row.origin}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <p className="font-medium">{rowDate(row)} · {t(`restaurantPos.${row.origin}`)}</p>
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
