import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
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

export function CancelReadyOrder({ orderId, orderNumber }: { orderId: string; orderNumber: number | string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const cancel = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("cancel_ready_manual_order", { p_order_id: orderId });
      if (error) throw error;
    },
    onSuccess: async () => {
      setOpen(false);
      toast.success(t("orderVoid.done"));
      await Promise.all(["business-orders", "admin-orders", "orders", "menu-para-manual", "order-history"]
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
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("orderVoid.confirm", { number: orderNumber })}</AlertDialogTitle>
          <AlertDialogDescription>{t("orderVoid.description")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={cancel.isPending}>{t("common.cancel")}</AlertDialogCancel>
          <Button type="button" variant="destructive" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            {t("orderVoid.action")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
