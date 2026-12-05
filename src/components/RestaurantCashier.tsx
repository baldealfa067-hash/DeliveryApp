import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { RestaurantPosSales } from "@/components/RestaurantPosSales";
import { RestaurantCashierHistory } from "@/components/RestaurantCashierQueue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { formatCFA } from "@/lib/format";
import type { Database } from "@/integrations/supabase/types";

type CashierDay = Database["public"]["Functions"]["get_restaurant_cashier_day"]["Returns"][number];

export const todayInBissau = () => new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Africa/Bissau", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date(Date.now() - 8 * 60 * 60 * 1000));

export function RestaurantCashier({ businessId, userId, businessName, view = "closing" }: { businessId: string; userId: string; businessName: string; view?: "closing" | "paid" }) {
  const { t } = useTranslation();
  const [businessDay, setBusinessDay] = useState(todayInBissau);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const day = selectedDay ?? businessDay;
  useEffect(() => {
    const refreshDay = () => setBusinessDay(todayInBissau());
    const interval = window.setInterval(refreshDay, 15000);
    window.addEventListener("focus", refreshDay);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshDay);
    };
  }, []);
  const report = useQuery({
    queryKey: ["restaurant-cashier", businessId, userId, day],
    enabled: view === "closing" && !!day,
    refetchInterval: 15000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_cashier_day", {
        p_business_id: businessId, p_day: day,
      }).single();
      if (error) throw error;
      return data;
    },
  });

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-lg border bg-card p-4">
        <h2 className="font-semibold">{t(view === "paid" ? "restaurantPos.paidOrders" : "restaurantPos.closing")}</h2>
        <p className="text-sm text-muted-foreground">{t("cashier.myPayments")}</p>
        <p className="text-xs text-muted-foreground">{t("cashier.businessDay")}</p>
        <label className="block space-y-1 text-sm">
          <span>{t("cashier.day")}</span>
          <Input type="date" max={businessDay} value={day} onChange={(event) => setSelectedDay(event.target.value === businessDay ? null : event.target.value)} />
        </label>
        {report.isError && <p role="alert" className="text-sm">{t("cashier.loadFailed")}</p>}
        {report.data && <CountForm key={`${userId}-${day}`} businessId={businessId} day={day} summary={report.data} />}
        {view === "paid" && day && <RestaurantCashierHistory businessId={businessId} businessName={businessName} day={day} userId={userId} />}
      </section>
      {view === "paid" && day && <RestaurantPosSales businessId={businessId} userId={userId} businessDay={businessDay} day={day} />}
      {view === "paid" && <RestaurantPosSales businessId={businessId} userId={userId} businessDay={businessDay}
        onDay={(value) => setSelectedDay(value === businessDay ? null : value)} />}
    </div>
  );
}

function CountForm({ businessId, day, summary }: { businessId: string; day: string; summary: CashierDay }) {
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
  const countsMatch = summary.counted_cash !== null && summary.counted_orange !== null
    && Number(cash) === summary.counted_cash && Number(orange) === summary.counted_orange
    && summary.expected_cash === summary.cash && summary.expected_orange === summary.orange
    && summary.expected_sales === summary.sale_count;
  return (
    <div className="space-y-3 text-sm">
      <p className="font-medium">{t("cashier.saleCount", { count: summary.sale_count })} · {formatCFA(summary.cash + summary.orange)}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {inputs.map(({ method, value, setValue, expected }) => {
          const difference = Number(value) - expected;
          return (
            <div key={method} className="space-y-2 rounded-lg border p-3">
              <p className="font-medium">{t(`cashier.${method}`)} · {formatCFA(expected)}</p>
              <label className="block space-y-1">
                <span>{t("cashier.counted", { method: t(`cashier.${method}`) })}</span>
                <Input inputMode="numeric" maxLength={9} value={value} disabled={save.isPending}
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
      {countsMatch && <p>{t("cashier.countSaved")}</p>}
      <Button type="button" disabled={countsMatch || !cash || !orange || save.isPending} onClick={() => save.mutate()}>
        {t("cashier.saveCount")}
      </Button>
    </div>
  );
}
