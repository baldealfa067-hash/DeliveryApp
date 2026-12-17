import { useRestaurantCashierSettings } from "@/components/RestaurantCashierSettings";
import { RestaurantCashierSessions } from "@/components/RestaurantCashierSessions";
import { useState } from "react";
import { useRestaurantBusinessDay } from "@/hooks/useRestaurantBusinessDay";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { RestaurantSalesDay } from "@/components/RestaurantSalesDay";
import { RestaurantCashierHistory } from "@/components/RestaurantCashierQueue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { formatCFA } from "@/lib/format";
import type { Database } from "@/integrations/supabase/types";

const DAILY_COUNT_PILOT_BUSINESS_ID = "68acd885-2cde-44c9-b174-2525a9091b7d";

type CashierDay = Database["public"]["Functions"]["get_restaurant_cashier_day"]["Returns"][number];

export function RestaurantCashier({ businessId, userId, businessName, view = "closing" }: { businessId: string; userId: string; businessName: string; view?: "closing" | "paid" }) {
  const { t } = useTranslation();
  const businessDay = useRestaurantBusinessDay();
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const day = selectedDay ?? businessDay;
  const dailyCountPilot = businessId === DAILY_COUNT_PILOT_BUSINESS_ID;
  const [showDailyOverride, setShowDailyOverride] = useState<boolean | null>(null);
  const showDailyCount = showDailyOverride ?? dailyCountPilot;
  const settings = useRestaurantCashierSettings(businessId, view === "closing");
  const report = useQuery({
    queryKey: ["restaurant-cashier", businessId, userId, day],
    enabled: view === "closing" && settings.isSuccess && (!settings.data || showDailyCount) && !!day,
    refetchInterval: 15000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_cashier_day", {
        p_business_id: businessId, p_day: day,
      }).single();
      if (error) throw error;
      return data;
    },
  });

  if (view === "closing" && settings.isError) return <Button variant="outline" onClick={() => void settings.refetch()}>{t("common.tryAgain")}</Button>;
  if (view === "closing" && settings.isPending) return <p role="status">{t("common.loading")}</p>;
  if (view === "closing" && settings.data && !showDailyCount) {
    const dailyButton = <Button type="button" variant="outline" onClick={() => {
      setSelectedDay(null);
      setShowDailyOverride(true);
    }}>{t(dailyCountPilot ? "cashierOpening.dailyCount" : "cashierOpening.dailyHistory")}</Button>;
    return <div className="space-y-3">
      {dailyCountPilot && dailyButton}
      <RestaurantCashierSessions businessId={businessId} userId={userId} mode={settings.data.mode} />
      {!dailyCountPilot && dailyButton}
    </div>;
  }

  return (
    <div className="space-y-4">
      {view === "paid" ? (
        <>
          <RestaurantSalesDay businessId={businessId} userId={userId} businessDay={businessDay}
            day={day} onDayChange={setSelectedDay} all={false} />
          <section className="rounded-lg border bg-card p-4">
            <RestaurantCashierHistory businessId={businessId} businessName={businessName} day={day} userId={userId} />
          </section>
        </>
      ) : (
        <section className="space-y-3 rounded-lg border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">{showDailyCount ? t(dailyCountPilot ? "cashierOpening.dailyCount" : "cashierOpening.dailyHistory") : t("restaurantPos.closing")}</h2>
            {showDailyCount && settings.data && <Button type="button" variant="outline" onClick={() => {
              setSelectedDay(null);
              setShowDailyOverride(false);
            }}>{t(dailyCountPilot ? "cashierOpening.shiftHistory" : "cashierOpening.sessions")}</Button>}
          </div>
          <p className="text-sm text-muted-foreground">{t("cashier.myPayments")}</p>
          <p className="text-xs text-muted-foreground">{t("cashier.businessDay")}</p>
          {showDailyCount && dailyCountPilot && <p className="text-sm text-muted-foreground">{t("cashierOpening.dailyCountHint", { defaultValue: "Confirma só a contagem desta data. Não fecha nem altera o turno." })}</p>}
          <label className="block space-y-1 text-sm">
            <span>{t("cashier.day")}</span>
            <Input type="date" max={businessDay} value={day} onChange={(event) => {
              const date = event.target.value;
              if (!date || date <= businessDay) setSelectedDay(date && date !== businessDay ? date : null);
            }} />
          </label>
          {report.isError && <p role="alert" className="text-sm">{t("cashier.loadFailed")}</p>}
          {report.data && <CountForm key={`${userId}-${day}`} businessId={businessId} day={day} summary={report.data} readOnly={showDailyCount && (!dailyCountPilot || day !== businessDay)} daily={showDailyCount} />}
        </section>
      )}

    </div>
  );
}

function CountForm({ businessId, day, summary, readOnly, daily }: { businessId: string; day: string; summary: CashierDay; readOnly: boolean; daily: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [cash, setCash] = useState(summary.counted_cash?.toString() ?? "");
  const [orange, setOrange] = useState(summary.counted_orange?.toString() ?? "");
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("save_restaurant_cashier_count", {
        p_business_id: businessId, p_day: day, p_cash: Number(cash), p_orange: Number(orange),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["restaurant-cashier", businessId] });
      toast.success(t("cashier.countSaved"));
    },
    onError: (error) => toast.error(error.message),
  });
  const inputs = [
    { method: "cash", value: cash, setValue: setCash, expected: summary.cash },
    { method: "orange_money", value: orange, setValue: setOrange, expected: summary.orange },
  ];
  const hasCount = summary.counted_cash !== null && summary.counted_orange !== null;
  const postedCountIsCurrent = hasCount && summary.expected_cash === summary.cash
    && summary.expected_orange === summary.orange && summary.expected_sales === summary.sale_count;
  const countsMatch = postedCountIsCurrent
    && Number(cash) === summary.counted_cash && Number(orange) === summary.counted_orange;
  return (
    <div className="space-y-3 text-sm">
      {daily && !readOnly && <p role="status" className="text-muted-foreground">
        {t(postedCountIsCurrent ? "cashier.countSaved" : hasCount
          ? "cashierOpening.dailyCountChanged" : "cashierOpening.dailyCountPending")}
      </p>}
      <p className="font-medium">{t("cashier.saleCount", { count: summary.sale_count })} · {formatCFA(summary.cash + summary.orange)}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {inputs.map(({ method, value, setValue, expected }) => {
          const difference = Number(value) - expected;
          return (
            <div key={method} className="space-y-2 rounded-lg border p-3">
              <p className="font-medium">{t(`cashier.${method}`)} · {formatCFA(expected)}</p>
              <label className="block space-y-1">
                <span>{t("cashier.counted", { method: t(`cashier.${method}`) })}</span>
                <Input inputMode="numeric" maxLength={9} value={value} disabled={readOnly || save.isPending}
                  onChange={(event) => setValue(event.target.value.replace(/\D/g, ""))} />
              </label>
              {value !== "" && <p aria-live="polite">
                {difference === 0 ? t("cashier.balanced")
                  : t(difference < 0 ? "cashier.short" : "cashier.over", { amount: formatCFA(Math.abs(difference)) })}
              </p>}
            </div>
          );
        })}
      </div>
      {countsMatch && (!daily || readOnly) && <p>{t("cashier.countSaved")}</p>}
      {!readOnly && <Button type="button" disabled={countsMatch || !cash || !orange || save.isPending} onClick={() => save.mutate()}>
        {daily ? t("cashierOpening.confirmDailyCount", { defaultValue: "Confirmar contagem do dia" }) : t("cashier.saveCount")}
      </Button>}
    </div>
  );
}
