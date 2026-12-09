import { useEffect, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import {
  posQueueChanged, readPosQueue, removePosOrder, savePosOrder, submitPosOrder, type PosQueueScope, type QueuedPosOrder,
} from "@/lib/restaurantPosQueue";

function refreshSales(qc: QueryClient, businessId: string) {
  for (const key of ["business-orders", "restaurant-tables", "restaurant-cashier-queue", "menu-para-manual"]) {
    void qc.invalidateQueries({ queryKey: [key, businessId] });
  }
}

export function RestaurantPosQueue({ businessId, operatorId }: PosQueueScope) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [orders, setOrders] = useState<QueuedPosOrder[]>([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [discard, setDiscard] = useState<QueuedPosOrder | null>(null);

  useEffect(() => {
    const scope = { businessId, operatorId };
    let active = true;
    let syncing = false;

    function refresh() {
      setOnline(navigator.onLine);
      try {
        const current = readPosQueue(scope);
        setOrders(current);
        return current;
      } catch {
        return [];
      }
    }

    async function sync() {
      const current = refresh();
      if (!navigator.onLine || syncing || !current.some((order) => !order.error)) return;
      syncing = true;
      try {
        let sent = false;
        for (const order of current) {
          if (!active || !navigator.onLine) break;
          if (order.error) continue;
          const result = await submitPosOrder(order);
          if (result.status === "sent") sent = true;
          if (result.status === "pending") break;
        }
        if (sent) refreshSales(qc, businessId);
      } finally {
        syncing = false;
      }
    }

    void sync();
    const interval = window.setInterval(sync, 15_000);
    window.addEventListener(posQueueChanged, refresh);
    window.addEventListener("storage", refresh);
    window.addEventListener("online", sync);
    window.addEventListener("offline", refresh);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener(posQueueChanged, refresh);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", refresh);
    };
  }, [businessId, operatorId, qc]);

  async function retry(order: QueuedPosOrder) {
    setRetrying(order.args.p_request_id);
    try {
      const pendingOrder = { ...order, error: undefined };
      savePosOrder(pendingOrder);
      if ((await submitPosOrder(pendingOrder)).status === "sent") refreshSales(qc, businessId);
    } catch {
      toast.error(t("posQueue.storageError"));
    } finally {
      setRetrying(null);
    }
  }

  if (online && !orders.length) return null;
  return (
    <section className="space-y-2 rounded-lg border bg-background p-2 text-sm">
      <p className="font-medium" role="status">
        {!online ? t("posQueue.offline") : t("posQueue.title")}
        {orders.length > 0 && ` (${orders.length})`}
      </p>
      {!online && <p className="text-xs text-muted-foreground">{t("posQueue.offlineHint")}</p>}
      {orders.length > 0 && <ul className="max-h-64 space-y-2 overflow-auto">
        {orders.map((order) => (
          <li key={order.args.p_request_id} className="space-y-1 border-t pt-2">
            <p className="font-medium">
              {order.args.p_table_number != null
                ? t("manualOrder.table", { number: order.args.p_table_number })
                : t(order.args.p_consumption_option === "para_levar" ? "manualOrder.modeTakeaway" : "restaurantTables.waiting")}
              {" · "}{new Date(order.createdAt).toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" })}
            </p>
            <p className="break-words text-xs">{order.itemsLabel}</p>
            {order.error ? <>
              <p className="break-words text-xs text-destructive">{order.error}</p>
              <div className="flex flex-wrap gap-1">
                <Button size="sm" variant="outline" disabled={!online || retrying !== null}
                  onClick={() => void retry(order)}>{t("common.tryAgain")}</Button>
                <Button size="sm" variant="ghost" disabled={retrying !== null}
                  onClick={() => setDiscard(order)}>{t("posQueue.discard")}</Button>
              </div>
            </> : <p className="text-xs text-muted-foreground">{t("posQueue.waiting")}</p>}
          </li>
        ))}
      </ul>}
      <ConfirmDialog open={discard !== null} onOpenChange={(open) => { if (!open) setDiscard(null); }}
        title={t("posQueue.discardTitle")} description={t("posQueue.discardHint")}
        confirmLabel={t("posQueue.discard")} destructive onConfirm={() => {
          if (discard) removePosOrder(discard);
          setDiscard(null);
        }} />
    </section>
  );
}
