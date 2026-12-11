import { useTranslation } from "react-i18next";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { formatCFA } from "@/lib/format";
import {
  getMenuPrice,
  type PromotionFields,
} from "@/lib/menuPromotions";

type Item = PromotionFields & {
  id: string;
  name: string;
};

type Props = {
  item: Item;
  businessId: string;
  onClose: () => void;
  onSaved: () => void;
};

export function MenuPromotionDialog({
  item,
  businessId,
  onClose,
  onSaved,
}: Props) {
  const { t } = useTranslation();
  const [percent, setPercent] = useState(
    String(item.promotion_percent || 10)
  );
  const [duration, setDuration] = useState(
    item.promotion_enabled && item.promotion_ends_at &&
    Date.parse(item.promotion_ends_at) > Date.now()
      ? "preserve"
      : "manual"
  );
  const [saving, setSaving] = useState(false);

  const discount = Number(percent);
  const valid =
    Number.isFinite(discount) &&
    discount >= 1 &&
    discount <= 99 &&
    Math.abs(discount * 100 - Math.round(discount * 100)) < 0.000001;

  const preview = getMenuPrice({
    price: item.price,
    promotion_enabled: true,
    promotion_percent: discount,
  });

  async function save(enabled: boolean) {
    if (saving || (enabled && !valid)) return;

    setSaving(true);

    const now = new Date();
    const endsAt =
      duration === "preserve"
        ? item.promotion_ends_at ?? null
        : duration === "manual"
        ? null
        : new Date(
            now.getTime() + Number(duration) * 86400000
          ).toISOString();

    try {
      const { data, error } = await supabase
        .from("menu_items")
        .update({
          promotion_enabled: enabled,
          promotion_percent: enabled ? discount : 0,
          promotion_starts_at: enabled
            ? now.toISOString()
            : null,
          promotion_ends_at: enabled ? endsAt : null,
        })
        .eq("id", item.id)
        .eq("business_id", businessId)
        .select("id")
        .single();

      if (error || !data) {
        throw error ?? new Error("Produto indisponivel");
      }

      toast.success(
        enabled
          ? t("menuPromotions.success")
          : t("menuPromotions.disabled")
      );

      onSaved();
      onClose();
    } catch {
      toast.error(t("menuPromotions.error"));
    } finally {
      setSaving(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(true);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("menuPromotions.manage")}</DialogTitle>
          <DialogDescription>{item.name}</DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="promotion-percent">
              {t("menuPromotions.discount")}
            </Label>
            <Input
              id="promotion-percent"
              type="number"
              min="1"
              max="99"
              step="0.01"
              value={percent}
              disabled={saving}
              onChange={(e) => setPercent(e.target.value)}
              required
            />
          </div>

          <div className="rounded-lg border p-4 space-y-2">
            <p className="text-sm text-muted-foreground">
              {t("menuPromotions.originalPrice")}
            </p>
            <p className="line-through">
              {formatCFA(item.price)}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("menuPromotions.promotionalPrice")}
            </p>
            <p className="text-2xl font-bold text-green-600">
              {valid ? formatCFA(preview) : "—"}
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="promotion-duration">
              {t("menuPromotions.duration")}
            </Label>
            <select
              id="promotion-duration"
              value={duration}
              disabled={saving}
              onChange={(e) => setDuration(e.target.value)}
              className="w-full rounded-md border bg-background p-2"
            >
              {item.promotion_enabled && item.promotion_ends_at &&
                Date.parse(item.promotion_ends_at) > Date.now() && (
                  <option value="preserve">
                    {t("menuPromotions.preserveDuration")}
                    {" — "}
                    {new Date(item.promotion_ends_at).toLocaleString()}
                  </option>
              )}
              <option value="manual">
                {t("menuPromotions.manual")}
              </option>
              <option value="1">{t("menuPromotions.day")}</option>
              <option value="7">{t("menuPromotions.week")}</option>
              <option value="30">{t("menuPromotions.month")}</option>
            </select>
          </div>

          <DialogFooter className="gap-2">
            {item.promotion_enabled && (
              <Button
                type="button"
                variant="destructive"
                disabled={saving}
                onClick={() => void save(false)}
              >
                {t("menuPromotions.disable")}
              </Button>
            )}

            <Button
              type="submit"
              disabled={saving || !valid}
            >
              {saving ? t("menuPromotions.saving") : t("menuPromotions.apply")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
