import { useEffect, useRef, useState } from "react";
import { Bell, BellRing } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { showTestNotification } from "@/lib/push";
import { useBusinessOrders } from "@/hooks/useOrders";

function ring(context: AudioContext) {
  [659.25, 880].forEach((frequency, index) => {
    const start = context.currentTime + index * 0.14;
    const note = context.createOscillator();
    const volume = context.createGain();
    note.frequency.value = frequency;
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(0.18, start + 0.02);
    volume.gain.linearRampToValueAtTime(0, start + 0.18);
    note.connect(volume).connect(context.destination);
    note.start(start);
    note.stop(start + 0.18);
  });
}

export function RestaurantOrderAlerts({ businessId, onView }: { businessId: string; onView: () => void }) {
  const { t } = useTranslation();
  const { data: orders } = useBusinessOrders(businessId);
  const seen = useRef<Set<string>>();
  const audio = useRef<AudioContext>();
  const [soundOn, setSoundOn] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => () => {
    const context = audio.current;
    audio.current = undefined;
    if (context && context.state !== "closed") void context.close().catch(() => {});
  }, []);

  useEffect(() => {
    if (!orders) return;
    if (!seen.current) {
      seen.current = new Set(orders.map((order) => order.id));
      return;
    }
    const known = seen.current;
    const arrivals = orders.filter((order) => !known.has(order.id));
    arrivals.forEach((order) => known.add(order.id));
    if (!arrivals.length) return;

    for (const order of arrivals) {
      toast.info(t(order.source === "manual" ? "restaurantOrderAlert.manual" : "restaurantOrderAlert.online", {
        number: order.order_number,
      }), {
        id: `restaurant-order-${order.id}`,
        duration: 12000,
        action: { label: t("restaurantOrderAlert.view"), onClick: onView },
      });
    }
    if (soundOn && audio.current?.state === "running") ring(audio.current);
  }, [orders, onView, soundOn, t]);

  const toggleSound = async () => {
    if (soundOn) {
      setSoundOn(false);
      return;
    }
    try {
      const context = audio.current ??= new AudioContext();
      await context.resume();
      if (audio.current !== context) return;
      if (context.state !== "running") throw new Error("Audio context is suspended");
      ring(context);
      setSoundOn(true);
    } catch {
      toast.info(t("restaurantOrderAlert.unavailable"));
    }
  };

  const testNotification = async () => {
    setTesting(true);
    try {
      const result = await showTestNotification(t("restaurantOrderAlert.testTitle"), t("restaurantOrderAlert.testBody"));
      toast.info(t(`restaurantOrderAlert.test_${result}`));
    } catch {
      toast.error(t("restaurantOrderAlert.testFailed"));
    } finally {
      setTesting(false);
    }
  };

  const Icon = soundOn ? BellRing : Bell;
  return <div className="min-w-0 space-y-1">
    <Button type="button" variant="outline" size="sm" className="h-auto min-h-9 w-full min-w-0 justify-start gap-2 px-2 py-2 text-left"
      aria-pressed={soundOn} onClick={() => void toggleSound()}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 whitespace-normal break-words">{t(soundOn ? "restaurantOrderAlert.disable" : "restaurantOrderAlert.enable")}</span>
    </Button>
    <Button type="button" variant="ghost" size="sm" className="h-auto min-h-9 w-full min-w-0 justify-start whitespace-normal break-words px-2 py-2 text-left"
      disabled={testing} onClick={() => void testNotification()}>
      {t(testing ? "restaurantOrderAlert.testing" : "restaurantOrderAlert.test")}
    </Button>
  </div>;
}
