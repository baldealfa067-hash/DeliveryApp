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

type Closure = {closed_at:string;counted_cash:number;counted_orange:number;expected_cash:number;expected_orange:number;sale_count:number};
const dailyCloseRpc = supabase.rpc.bind(supabase) as unknown as (name:string,args:Record<string,unknown>)=>Promise<{data:Closure[]|null;error:{message:string;code?:string}|null}>;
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

  const pastDailyClose = dailyCountPilot && showDailyCount && day < businessDay;
  const closure = useQuery({
    queryKey: ["ak-house-cashier-daily-closure",businessId,userId,day],
    enabled: view === "closing" && settings.isSuccess && pastDailyClose,
    refetchInterval: 15000,
    queryFn: async () => {
      const {data,error} = await dailyCloseRpc("get_ak_house_cashier_daily_closure",{p_business_id:businessId,p_day:day});
      if(error) throw error;
      return data?.[0] ?? null;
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
            <h2 className="font-semibold">{pastDailyClose ? t("cashierOpening.dayClosing") : showDailyCount ? t(dailyCountPilot ? "cashierOpening.dailyCount" : "cashierOpening.dailyHistory") : t("restaurantPos.closing")}</h2>
            {showDailyCount && settings.data && <Button type="button" variant="outline" onClick={() => {
              setSelectedDay(null);
              setShowDailyOverride(false);
            }}>{t(dailyCountPilot ? "cashierOpening.shiftHistory" : "cashierOpening.sessions")}</Button>}
          </div>
          <p className="text-sm text-muted-foreground">{t("cashier.myPayments")}</p>
          <p className="text-xs text-muted-foreground">{t("cashier.businessDay")}</p>
          {showDailyCount && dailyCountPilot && <p className="text-sm text-muted-foreground">{t(pastDailyClose ? "cashierOpening.dayClosingHint" : "cashierOpening.dailyCountHint")}</p>}
          <label className="block space-y-1 text-sm">
            <span>{t("cashier.day")}</span>
            <Input type="date" max={businessDay} value={day} onChange={(event) => {
              const date = event.target.value;
              if (!date || date <= businessDay) setSelectedDay(date && date !== businessDay ? date : null);
            }} />
          </label>
          {report.isError && <p role="alert" className="text-sm">{t("cashier.loadFailed")}</p>}
          {pastDailyClose && !closure.isSuccess && (closure.isError ?
            <Button type="button" variant="outline" onClick={() => void closure.refetch()}>{t("common.tryAgain")}</Button> :
            <p role="status">{t("common.loading")}</p>)}
          {report.data && (!pastDailyClose || closure.isSuccess) &&
            <CountForm key={`${businessId}-${userId}-${day}-${closure.data?.closed_at ?? "open"}`}
              businessId={businessId} day={day} summary={report.data} readOnly={showDailyCount && !dailyCountPilot}
              daily={showDailyCount} pastDailyClose={pastDailyClose} closure={pastDailyClose ? closure.data ?? null : null} />}
        </section>
      )}

    </div>
  );
}

function CountForm({ businessId, day, summary, readOnly, daily, pastDailyClose, closure }: { businessId: string; day: string; summary: CashierDay; readOnly: boolean; daily: boolean; pastDailyClose: boolean; closure: Closure|null }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [cash, setCash] = useState((closure?.counted_cash ?? summary.counted_cash)?.toString() ?? "");
  const [orange, setOrange] = useState((closure?.counted_orange ?? summary.counted_orange)?.toString() ?? "");
  const save = useMutation({
    mutationFn: async () => {
      if(pastDailyClose){
        const {error} = await dailyCloseRpc("close_ak_house_cashier_day",{
          p_business_id:businessId,p_day:day,p_cash:Number(cash),p_orange:Number(orange),
          p_expected_cash:summary.cash,p_expected_orange:summary.orange,p_expected_sales:summary.sale_count,
        });
        if(error) throw error;
        return;
      }
      const { error } = await supabase.rpc("save_restaurant_cashier_count", {
        p_business_id: businessId, p_day: day, p_cash: Number(cash), p_orange: Number(orange),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["restaurant-cashier", businessId] });
      if(pastDailyClose) await qc.invalidateQueries({queryKey:["ak-house-cashier-daily-closure",businessId]});
      toast.success(t(pastDailyClose ? "cashierOpening.dayClosed" : "cashier.countSaved"));
    },
    onError: (error: {message:string;code?:string}) => {
      if(pastDailyClose && error.code==="PT409"){
        void qc.invalidateQueries({queryKey:["restaurant-cashier",businessId]});
        void qc.invalidateQueries({queryKey:["ak-house-cashier-daily-closure",businessId]});
      }
      toast.error(error.message);
    },
  });
  const inputs = [
    { method: "cash", value: cash, setValue: setCash, expected: closure?.expected_cash ?? summary.cash },
    { method: "orange_money", value: orange, setValue: setOrange, expected: closure?.expected_orange ?? summary.orange },
  ];
  const hasCount = summary.counted_cash !== null && summary.counted_orange !== null;
  const postedCountIsCurrent = hasCount && summary.expected_cash === summary.cash
    && summary.expected_orange === summary.orange && summary.expected_sales === summary.sale_count;
  const countsMatch = postedCountIsCurrent
    && Number(cash) === summary.counted_cash && Number(orange) === summary.counted_orange;
  const canClose = hasCount || summary.sale_count>0 || summary.cash!==0 || summary.orange!==0;
  const changedAfterClose = closure &&
    (closure.expected_cash!==summary.cash || closure.expected_orange!==summary.orange || closure.sale_count!==summary.sale_count);
  return (
    <div className="space-y-3 text-sm">
      {closure && <p role="status" className="font-medium">{t("cashierOpening.dayClosed")}</p>}
      {changedAfterClose && <p role="alert">{t("cashierOpening.dayChangedAfterClose")}</p>}
      {pastDailyClose && !closure && <p role="status">{t(canClose ? "cashierOpening.dailyCountPending" : "cashierOpening.dayNoActivity")}</p>}
      {daily && !readOnly && !pastDailyClose && <p role="status" className="text-muted-foreground">
        {t(postedCountIsCurrent ? "cashier.countSaved" : hasCount
          ? "cashierOpening.dailyCountChanged" : "cashierOpening.dailyCountPending")}
      </p>}
      <p className="font-medium">{t("cashier.saleCount", { count: closure?.sale_count ?? summary.sale_count })} · {formatCFA(inputs[0].expected + inputs[1].expected)}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {inputs.map(({ method, value, setValue, expected }) => {
          const difference = Number(value) - expected;
          return (
            <div key={method} className="space-y-2 rounded-lg border p-3">
              <p className="font-medium">{t(`cashier.${method}`)} · {formatCFA(expected)}</p>
              <label className="block space-y-1">
                <span>{t("cashier.counted", { method: t(`cashier.${method}`) })}</span>
                <Input inputMode="numeric" maxLength={9} value={value} disabled={readOnly || Boolean(closure) || save.isPending}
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
      {countsMatch && !pastDailyClose && (!daily || readOnly) && <p>{t("cashier.countSaved")}</p>}
      {!readOnly && !closure && <Button type="button" disabled={(pastDailyClose ? !canClose : countsMatch) || !cash || !orange || save.isPending} onClick={() => save.mutate()}>
        {pastDailyClose ? t("cashierOpening.confirmDayClose") : daily ? t("cashierOpening.confirmDailyCount") : t("cashier.saveCount")}
      </Button>}
    </div>
  );
}
