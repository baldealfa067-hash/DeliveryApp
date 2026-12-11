import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { Order } from "@/hooks/useOrders";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";

export const canMarkRestaurantOffers = (order: Order) =>
  ["novo", "confirmado", "em_preparacao", "pronto"].includes(order.status)
  && ["manual", "app"].includes(order.source)
  && order.payment_method !== "online"
  && order.payment_status === "pendente" && !order.payment_proof_url
  && order.items.some((item) => !item.complimentary);

export type RestaurantOfferDraft = {
  order: Order;
  itemIndex?: number;
  wholeOrder?: boolean;
  trigger: HTMLButtonElement;
};

type OfferSelection = { item_index: number; quantity: number };
type OfferRequest = { draft: RestaurantOfferDraft; offers: OfferSelection[] | null; reason: string };
type OfferResult = Pick<Order, "items" | "total" | "status" | "updated_at">;

export function RestaurantOrderOffers({ draft, onClose }: {
  draft: RestaurantOfferDraft | null;
  onClose: (opened: RestaurantOfferDraft) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { if (draft) trigger.current = draft.trigger; }, [draft]);

  const mark = useMutation({
    mutationFn: async ({ draft: { order }, offers, reason }: OfferRequest) => {
      const { data, error } = await supabase.rpc("mark_restaurant_order_offers", {
        p_order_id: order.id,
        p_expected_items: order.items as Json,
        p_offers: offers,
        p_reason: reason,
      });
      if (error) throw error;
      return data as OfferResult;
    },
    onSuccess: async (updated, { draft: saved }) => {
      const { order } = saved;
      const ordersKey = ["business-orders", order.business_id];
      // Stop a refresh that started before the mutation from restoring the old bill.
      await queryClient.cancelQueries({ queryKey: ordersKey });
      queryClient.setQueriesData<Order[]>({ queryKey: ordersKey }, (rows) => rows?.map((row) =>
        row.id === order.id && Date.parse(row.updated_at) <= Date.parse(updated.updated_at)
          ? { ...row, items: updated.items, total: updated.total, status: updated.status, updated_at: updated.updated_at }
          : row,
      ));
      onClose(saved);
      toast.success(t("restaurantGroup.offerSaved"));
      for (const key of ["business-orders", "restaurant-cashier-queue", "restaurant-tables"]) {
        void queryClient.invalidateQueries({ queryKey: [key, order.business_id] });
      }
    },
    onError: (error, { draft: attempted }) => {
      if ("code" in error && error.code === "PT409") {
        onClose(attempted);
        void queryClient.invalidateQueries({ queryKey: ["business-orders", attempted.order.business_id] });
      }
      toast.error(error.message || t("common.error"));
    },
  });

  return (
    <Dialog open={draft !== null} onOpenChange={(open) => { if (!open && draft) onClose(draft); }}>
      <DialogContent translate="no" className="notranslate max-h-[90dvh] w-[calc(100%-1rem)] gap-3 overflow-y-auto rounded-lg"
        onCloseAutoFocus={(event) => {
          if (trigger.current?.isConnected) {
            event.preventDefault();
            trigger.current.focus();
          }
        }}>
        {draft && <OfferForm key={`${draft.order.id}:${draft.wholeOrder}:${draft.itemIndex}`} draft={draft}
          pending={mark.isPending} onSave={(offers, reason) => mark.mutate({ draft, offers, reason })}
          onCancel={() => onClose(draft)} />}
      </DialogContent>
    </Dialog>
  );
}

function OfferForm({ draft, pending, onSave, onCancel }: {
  draft: RestaurantOfferDraft; pending: boolean;
  onSave: (offers: OfferSelection[] | null, reason: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const { order, itemIndex, wholeOrder } = draft;
  const [quantities, setQuantities] = useState<Record<number, string>>(() => itemIndex === undefined ? {} : { [itemIndex]: "1" });
  const [reason, setReason] = useState("");
  const offers = Object.entries(quantities).map(([index, qty]) => ({ item_index: Number(index), quantity: Number(qty) }));
  const validOffers = offers.length > 0 && offers.every(({ item_index, quantity }) =>
    Number.isInteger(quantity) && quantity >= 1 && quantity <= order.items[item_index].qty,
  );
  const canSave = !pending && !!reason.trim() && (wholeOrder || validOffers);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSave) onSave(wholeOrder ? null : offers, reason.trim());
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t(wholeOrder ? "restaurantGroup.wholeOrder" : "restaurantGroup.selectOffers")}</DialogTitle>
        <DialogDescription>#{order.order_number}</DialogDescription>
      </DialogHeader>
      <form className="flex min-h-0 flex-col gap-3" onSubmit={submit}>
        {!wholeOrder && <div className="max-h-[48dvh] space-y-2 overflow-y-auto overscroll-contain px-1"
          role="group" aria-label={t("restaurantGroup.selectOffers")}>
          {order.items.map((item, index) => {
            if (item.complimentary) return null;
            const selected = quantities[index] !== undefined;
            return <div key={index} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border p-2">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={selected} disabled={pending}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setQuantities((previous) => {
                      if (checked) return { ...previous, [index]: "1" };
                      const next = { ...previous };
                      delete next[index];
                      return next;
                    });
                  }} />
                <span className="min-w-0 break-words">{item.qty} × {item.name}</span>
              </label>
              {selected && <Input className="w-20 shrink-0" type="number" min="1" max={item.qty} step="1"
                aria-label={t("restaurantGroup.quantityForItem", { name: item.name })} value={quantities[index]} disabled={pending}
                onChange={(event) => setQuantities({ ...quantities, [index]: event.target.value })} />}
            </div>;
          })}
        </div>}
        <label className="block shrink-0 text-sm">{t("restaurantOps.description")}
          <Input value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} disabled={pending} />
        </label>
        <DialogFooter className="shrink-0 gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>{t("common.cancel")}</Button>
          <Button type="submit" disabled={!canSave}>{t(pending ? "common.saving" : "restaurantGroup.applyOffer")}</Button>
        </DialogFooter>
      </form>
    </>
  );
}
