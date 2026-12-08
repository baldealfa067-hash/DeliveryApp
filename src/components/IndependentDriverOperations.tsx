import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@/components/ui/card";
import { LoadError } from "@/components/LoadError";
import { supabase } from "@/integrations/supabase/client";
import { formatCFA } from "@/lib/format";

export const IndependentDriverFinance = ({ driverId, monthEarnings }: { driverId: string; monthEarnings?: number }) => {
  const { t, i18n } = useTranslation();
  const finance = useQuery({
    queryKey: ["independent-driver-finance", driverId],
    queryFn: async () => {
      const [summary, movements] = await Promise.all([
        supabase.rpc("get_independent_driver_finance"),
        supabase.from("ledger_entries").select("id, entry_type, amount, base_amount, rate, created_at")
          .eq("driver_id", driverId).eq("account_kind", "driver").eq("counterparty", "platform")
          .order("created_at", { ascending: false }).limit(30),
      ]);
      if (summary.error) throw summary.error;
      if (movements.error) throw movements.error;
      return { summary: summary.data[0], movements: movements.data };
    },
  });
  if (finance.isError) return <LoadError onRetry={() => void finance.refetch()} />;
  if (finance.isLoading) return <p role="status">{t("common.loading")}</p>;
  if (!finance.data?.summary) return null;

  const { summary, movements } = finance.data;
  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap justify-between gap-4">
          {monthEarnings != null && (
            <div><p className="text-sm text-muted-foreground">{t("deliveryContactImage.monthlyGross")}</p><p className="text-xl font-bold">{formatCFA(monthEarnings)}</p></div>
          )}
          <div><p className="text-sm text-muted-foreground">{t("driverDashboard.platformBalance")}</p><p className="text-xl font-bold">{formatCFA(Number(summary.saldo_plataforma))}</p></div>
          <div><p className="text-sm text-muted-foreground">{t("fleetDashboard.commissionGenerated")}</p><p className="font-semibold">{formatCFA(Number(summary.comissao_gerada))}</p></div>
        </div>
        <p className="text-sm">{t("driverDashboard.deliveryCommission", { rate: summary.taxa_actual })}</p>
        <h2 className="font-semibold">{t("driverDashboard.recentMovements")}</h2>
        {movements.length ? (
          <ul className="divide-y">
            {movements.map((movement) => (
              <li key={movement.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <p>{movement.entry_type === "comissao_motorista" ? t("driverDashboard.commissionEntry") : t("fleetDashboard.entry.reversao")}</p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(movement.created_at).toLocaleDateString(i18n.language === "kri" ? "pt" : i18n.language)}
                    {movement.base_amount != null && movement.rate != null && ` · ${formatCFA(Number(movement.base_amount))} × ${movement.rate}%`}
                  </p>
                </div>
                <p className="font-medium">{formatCFA(Number(movement.amount))}</p>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{t("driverDashboard.noFinanceMovements")}</p>}
      </CardContent>
    </Card>
  );
};
