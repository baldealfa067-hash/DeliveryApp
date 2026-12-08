import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { restaurantOrderSoundKey, useRestaurantOrderSound } from "@/hooks/useRestaurantOrderSound";
import { orderTones, playOrderSound, type OrderTone } from "@/lib/restaurantOrderSound";
import { supabase } from "@/integrations/supabase/client";

export function RestaurantOrderSoundSettings({ businessId }: { businessId: string }) {
  const { t } = useTranslation();
  const cache = useQueryClient();
  const saved = useRestaurantOrderSound(businessId);
  const [selection, setSelection] = useState<OrderTone | null>(null);
  const tone = selection ?? saved.data ?? "classic";
  const audio = useRef<AudioContext>();

  useEffect(() => () => {
    if (audio.current) void audio.current.close().catch(() => {});
    audio.current = undefined;
  }, []);

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("restaurant_order_sound_settings").upsert({ business_id: businessId, tone });
      if (error) throw error;
      return tone;
    },
    onSuccess: (savedTone) => {
      cache.setQueryData(restaurantOrderSoundKey(businessId), savedTone);
      toast.success(t("restaurantOrderAlert.soundSaved"));
    },
    onError: () => toast.error(t("common.error")),
  });

  const preview = async () => {
    try {
      const context = audio.current ??= new AudioContext();
      await context.resume();
      if (audio.current !== context) return;
      if (context.state !== "running") throw new Error("Audio is suspended");
      playOrderSound(context, tone);
    } catch {
      toast.info(t("restaurantOrderAlert.unavailable"));
    }
  };

  return <section className="space-y-3 rounded-lg border bg-card p-4">
    <h2 className="font-semibold">{t("restaurantOrderAlert.soundSettings")}</h2>
    {saved.isError ? <Button variant="outline" onClick={() => void saved.refetch()}>{t("common.tryAgain")}</Button>
      : saved.isPending ? <p role="status">{t("common.loading")}</p>
      : <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (!save.isPending) save.mutate(); }}>
        <label className="block max-w-sm space-y-1 text-sm">
          <span>{t("restaurantOrderAlert.tone")}</span>
          <select className="block h-10 w-full rounded-md border bg-background px-2" value={tone}
            disabled={save.isPending} onChange={(event) => setSelection(event.target.value as OrderTone)}>
            {orderTones.map((option) => <option key={option} value={option}>{t(`restaurantOrderAlert.tone_${option}`)}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => void preview()}>{t("restaurantOrderAlert.preview")}</Button>
          <Button disabled={save.isPending || tone === saved.data}>{t("common.save")}</Button>
        </div>
      </form>}
  </section>;
}
