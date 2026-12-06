import { RestaurantPosSales } from "@/components/RestaurantPosSales";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRestaurantPosSales } from "@/hooks/useBusinessSales";
import { formatCFA } from "@/lib/format";

export function RestaurantSalesDay({ businessId, userId, businessDay, day: controlledDay, onDayChange, all }: {
  businessId: string;
  userId: string;
  businessDay: string;
  all: boolean;
  day?: string;
  onDayChange?: (day: string | null) => void;
}) {
  const { t } = useTranslation();
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const day = controlledDay ?? selectedDay ?? businessDay;
  const report = useRestaurantPosSales(businessId, userId, day, "day", all);
  const rows = report.data ?? [];
  const total = rows.reduce((sum, row) => sum + Number(row.amount), 0);
  const count = rows.reduce((sum, row) => sum + Number(row.order_count), 0);

  return (
    <Card className="border-primary/20 bg-primary/5">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-semibold">{t(day === businessDay ? "businessDashboard.salesToday" : "restaurantPos.dailyHistory")}</h2>
            {!all && <p className="text-sm text-muted-foreground">{t("cashier.myPayments")}</p>}
            <p className="text-xs text-muted-foreground">{t("cashier.businessDay")}</p>
          </div>
          <label className="space-y-1 text-sm">
            <span>{t("cashier.day")}</span>
            <Input type="date" value={day} max={businessDay} onChange={(event) => {
              const date = event.target.value;
              if (!date || date <= businessDay) {
                (onDayChange ?? setSelectedDay)(date && date !== businessDay ? date : null);
              }
            }} />
          </label>
        </div>
        <RestaurantPosSales businessId={businessId} userId={userId} businessDay={businessDay}
          day={day} all={all} printOnly />
        {report.isError ? (
          <Button variant="outline" onClick={() => void report.refetch()}>{t("cashier.loadFailed")}</Button>
        ) : report.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">{t("admin.loading")}</p>
        ) : (
          <div className="flex flex-wrap items-baseline gap-3">
            <strong className="text-3xl text-primary tabular-nums">{formatCFA(total)}</strong>
            <span className="text-sm text-muted-foreground">{count} {t("businessDashboard.orders")}</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
