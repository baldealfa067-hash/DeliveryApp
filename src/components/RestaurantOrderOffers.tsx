import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { Order } from "@/hooks/useOrders";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { formatCFA } from "@/lib/format";

const isOpen = (order: Order) => ["novo", "confirmado", "em_preparacao", "pronto"].includes(order.status);

export function RestaurantOrderOffers({ order }: { order: Order }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [itemIndex, setItemIndex] = useState("");
  const mark = useMutation({
    mutationFn: async (selection: string) => {
      const { error } = await supabase.rpc("mark_restaurant_order_offer", {
        p_order_id: order.id,
        p_expected_items: order.items as Json,
        p_item_index: selection === "all" ? null : Number(selection),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["business-orders", order.business_id] });
      setItemIndex("");
      toast.success(t("restaurantGroup.offerSaved"));
    },
    onError: (error) => toast.error(error.message),
  });

  if (!isOpen(order) || order.source !== "manual" || order.payment_method === "online"
    || order.payment_status !== "pendente" || order.payment_proof_url
    || order.items.every((item) => item.complimentary)) return null;

  return (
    <section className="space-y-2 rounded-lg border p-3">
      <h3 className="text-sm font-semibold">{t("restaurantGroup.markOffer")}</h3>
      <div className="flex flex-wrap gap-2">
        <select aria-label={t("restaurantGroup.offerTarget")} value={itemIndex}
          className="min-w-0 flex-1 rounded-lg border bg-background px-2 py-2 text-sm"
          onChange={(event) => setItemIndex(event.target.value)}>
          <option value="">{t("restaurantGroup.offerTarget")}</option>
          {order.items.map((item, index) => !item.complimentary && (
            <option key={index} value={index}>{item.qty} × {item.name} · {formatCFA(item.price * item.qty)}</option>
          ))}
          <option value="all">{t("restaurantGroup.wholeOrder")}</option>
        </select>
        <Button type="button" variant="outline" disabled={!itemIndex || mark.isPending}
          onClick={() => mark.mutate(itemIndex)}>{t("restaurantGroup.applyOffer")}</Button>
      </div>
    </section>
  );
}
