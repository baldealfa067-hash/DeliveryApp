import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { Order } from "@/hooks/useOrders";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { Input } from "@/components/ui/input";
import { Gift } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";

const isOpen = (order: Order) => ["novo", "confirmado", "em_preparacao", "pronto"].includes(order.status);

export function RestaurantOrderOffers({ order, index, wholeOrder }: { order: Order; index?: number; wholeOrder?: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState("");
  const mark = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("mark_restaurant_order_offer", {
        p_order_id: order.id,
        p_expected_items: order.items as Json,
        p_item_index: wholeOrder ? null : index ?? null,
        p_quantity: wholeOrder ? null : Number(quantity),
        p_reason: reason.trim(),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setOpen(false);
      toast.success(t("restaurantGroup.offerSaved"));

      void Promise.all(
        ["business-orders", "restaurant-cashier-queue", "restaurant-tables"].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key, order.business_id] }),
        ),
      );
    },
    onError: (error) => toast.error(error.message),
  });

  if (!isOpen(order) || order.source !== "manual" || order.payment_method === "online"
    || order.payment_status !== "pendente" || order.payment_proof_url
    || order.items.every((item) => item.complimentary)) return null;

  const item = index === undefined ? undefined : order.items[index];
  if (!wholeOrder && (!item || item.complimentary)) return null;
  const validQuantity = wholeOrder || (!!item && Number.isInteger(Number(quantity)) && Number(quantity) >= 1 && Number(quantity) <= item.qty);
  const label = t(wholeOrder ? "restaurantGroup.wholeOrder" : "restaurantGroup.markOffer");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button type="button" size={wholeOrder ? "sm" : "icon"} variant="ghost"
        aria-label={label} title={label} onClick={() => { setQuantity("1"); setReason(""); setOpen(true); }}>
        <Gift className="h-4 w-4" aria-hidden="true" />
        {wholeOrder && label}
      </Button>
      <DialogContent translate="no" className="notranslate">
        <DialogHeader>
          <DialogTitle>{t("restaurantGroup.markOffer")}</DialogTitle>
          <DialogDescription>{item ? `${item.qty} × ${item.name}` : `${label} #${order.order_number}`}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {item && <label className="block text-sm">{t("restaurantOps.quantity")}
            <Input type="number" min="1" max={item.qty} step="1" value={quantity}
              onChange={(event) => setQuantity(event.target.value)} disabled={mark.isPending} />
          </label>}
          <label className="block text-sm">{t("restaurantOps.description")}
            <Input value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} disabled={mark.isPending} />
          </label>
        </div>
        <DialogFooter>
          <Button type="button" disabled={mark.isPending || !validQuantity || !reason.trim()} onClick={() => mark.mutate()}>{t("restaurantGroup.applyOffer")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
