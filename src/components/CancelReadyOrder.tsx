import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";

export function canCancelReadyOrder(order: {
  source?: string | null;
  status: string;
  consumption_option: string | null;
  payment_status: string | null;
  payment_method: string | null;
  payment_proof_url: string | null;
}) {
  return order.source === "manual" && order.status === "pronto"
    && (order.consumption_option === "comer_no_local" || order.consumption_option === "para_levar")
    && order.payment_status === "pendente" && order.payment_method !== "online" && !order.payment_proof_url;
}

export function CancelReadyOrder({ orderId, orderNumber, ownerCancellation, mayBePaid }: {
  orderId: string;
  orderNumber: number | string;
  ownerCancellation?: boolean;
  mayBePaid?: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [refundConfirmed, setRefundConfirmed] = useState(false);
  const cancel = useMutation({
    mutationFn: async () => {
      const { error } = ownerCancellation
        ? await supabase.rpc("void_restaurant_order", {
          p_order_id: orderId, p_reason: reason.trim(), p_refund_confirmed: refundConfirmed,
        })
        : await supabase.rpc("cancel_ready_manual_order", { p_order_id: orderId });
      if (error) throw error;
    },
    onSuccess: async () => {
      setOpen(false);
      setReason("");
      setRefundConfirmed(false);
      toast.success(t("orderVoid.done"));
      await Promise.all([
        "business-orders", "admin-orders", "orders", "menu-para-manual", "order-history", "customer-orders",
        "restaurant-checkout-receipt", "restaurant-cashier", "restaurant-cashier-queue", "restaurant-cashier-history",
        "business-sales-stats", "business-daily-sales", "business-sales-shift", "restaurant-tables", "restaurant-pos-sales",
      ]
        .map((key) => qc.invalidateQueries({ queryKey: [key] })));
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!cancel.isPending) setOpen(next); }}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="text-destructive hover:text-destructive">
          {t("orderVoid.action")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="max-h-[85dvh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("orderVoid.confirm", { number: orderNumber })}</AlertDialogTitle>
          <AlertDialogDescription>{t("orderVoid.description")}</AlertDialogDescription>
        </AlertDialogHeader>
        {ownerCancellation && (
          <div className="space-y-3 text-sm">
            <label className="block space-y-1">
              <span>{t("orderVoid.reason")}</span>
              <Input maxLength={300} value={reason} disabled={cancel.isPending}
                onChange={(event) => setReason(event.target.value)} />
            </label>
            {mayBePaid && (
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={refundConfirmed} disabled={cancel.isPending}
                  onChange={(event) => setRefundConfirmed(event.target.checked)} />
                {t("orderVoid.confirmRefund")}
              </label>
            )}
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={cancel.isPending}>{t("common.cancel")}</AlertDialogCancel>
          <Button type="button" variant="destructive" disabled={cancel.isPending || (ownerCancellation && (!reason.trim() || (mayBePaid && !refundConfirmed)))} onClick={() => cancel.mutate()}>
            {t("orderVoid.action")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
