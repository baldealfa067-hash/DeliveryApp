import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCFA } from "@/lib/format";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

type Session = Database["public"]["Functions"]["get_restaurant_cashier_sessions"]["Returns"][number];

export function RestaurantCashierSessions({ businessId, userId, mode }: {
  businessId: string; userId: string; mode: Session["mode"];
}) {
  const { t, i18n } = useTranslation();
  const [selectedId, setSelectedId] = useState<string>();
  const sessions = useQuery({
    queryKey: ["restaurant-cashier-sessions", businessId, userId],
    refetchInterval: 10000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_cashier_sessions", { p_business_id: businessId });
      if (error) throw error;
      return data;
    },
  });
  const selected = sessions.data?.find((session) => session.id === selectedId) ?? sessions.data?.[0];
  const format = new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Bissau" });
  const date = (value: string) => format.format(new Date(value));

  return <section className="space-y-3 rounded-lg border bg-card p-4">
    <h2 className="font-semibold">{t("restaurantPos.closing")}</h2>
    <p className="text-sm text-muted-foreground">{t(`cashierOpening.${mode}Help`)}</p>
    {sessions.isError ? <Button variant="outline" onClick={() => void sessions.refetch()}>{t("common.tryAgain")}</Button>
      : !sessions.isSuccess ? <p role="status">{t("common.loading")}</p>
      : selected ? <>
        <label className="block space-y-1 text-sm">
          <span>{t("cashierOpening.session")}</span>
          <select className="block h-10 w-full rounded-md border bg-background px-2" value={selected.id}
            onChange={(event) => setSelectedId(event.target.value)}>
            {sessions.data.map((session) => <option key={session.id} value={session.id}>
              {date(session.opened_at)} · {t(session.closed_at ? "cashierOpening.closed" : "cashierOpening.pending")}
            </option>)}
          </select>
        </label>
        {selected.scheduled_end && <p className="text-sm">{t("cashierOpening.closes")} · {date(selected.scheduled_end)}</p>}
        {selected.closed_at && <p className="text-sm">{t("cashierOpening.closed")} · {date(selected.closed_at)}</p>}
        <CloseSession key={selected.id} businessId={businessId} session={selected} />
      </> : <p className="text-sm">{t("cashierOpening.noSession")}</p>}
  </section>;
}

function CloseSession({ businessId, session }: { businessId: string; session: Session }) {
  const { t } = useTranslation();
  const cache = useQueryClient();
  const [cash, setCash] = useState("");
  const [orange, setOrange] = useState("");
  const close = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("close_restaurant_cashier_session", {
        p_business_id: businessId, p_session_id: session.id,
        p_cash: Number(cash), p_orange: Number(orange), p_expected_cash: session.cash,
        p_expected_orange: session.orange, p_expected_sales: session.sale_count,
      });
      if (error) throw error;
    },
    onSuccess: () => toast.success(t("cashierOpening.closed")),
    onError: (error) => toast.error(error.message),
    onSettled: () => cache.invalidateQueries({ queryKey: ["restaurant-cashier-sessions", businessId] }),
  });
  const amounts = [
    { method: "cash", expected: session.cash, value: cash, setValue: setCash, counted: session.counted_cash },
    { method: "orange_money", expected: session.orange, value: orange, setValue: setOrange, counted: session.counted_orange },
  ];

  return <form className="space-y-3" onSubmit={(event) => {
    event.preventDefault();
    if (!session.closed_at && cash !== "" && orange !== "" && !close.isPending) close.mutate();
  }}>
    <p className="text-sm font-medium">{t("cashier.saleCount", { count: session.sale_count })} · {formatCFA(session.cash + session.orange)}</p>
    <div className="grid gap-3 sm:grid-cols-2">
      {amounts.map(({ method, expected, value, setValue, counted }) => {
        const label = t(`cashier.${method}`);
        const difference = (session.closed_at ? counted ?? 0 : Number(value)) - expected;
        return <div key={method} className="space-y-2 rounded-lg border p-3 text-sm">
          <p className="font-medium">{label} · {formatCFA(expected)}</p>
          {session.closed_at ? <p>{t("cashier.counted", { method: label })} · {formatCFA(counted ?? 0)}</p>
            : <label className="block space-y-1">
              {t("cashier.counted", { method: label })}
              <Input inputMode="numeric" maxLength={9} value={value} disabled={close.isPending}
                onChange={(event) => setValue(event.target.value.replace(/\D/g, ""))} />
            </label>}
          {(session.closed_at || value !== "") && <p aria-live="polite">{difference === 0 ? t("cashier.balanced")
            : t(difference < 0 ? "cashier.short" : "cashier.over", { amount: formatCFA(Math.abs(difference)) })}</p>}
        </div>;
      })}
    </div>
    {!session.closed_at && <Button type="submit" disabled={cash === "" || orange === "" || close.isPending}>{t("cashierOpening.confirmClose")}</Button>}
  </form>;
}
