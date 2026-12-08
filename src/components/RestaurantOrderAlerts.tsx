import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, BellRing } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { showTestNotification } from "@/lib/push";
import { useBusinessOrders } from "@/hooks/useOrders";
import { useRestaurantOrderSound } from "@/hooks/useRestaurantOrderSound";
import { playOrderSound } from "@/lib/restaurantOrderSound";

export function RestaurantOrderAlerts({ businessId, onView }: { businessId: string; onView: () => void }) {
  const { t } = useTranslation();
  const { data: orders } = useBusinessOrders(businessId);
  const seen = useRef<Set<string>>();
  const audio = useRef<AudioContext>();
  const { data: configuredTone } = useRestaurantOrderSound(businessId);
  const tone = configuredTone ?? "classic";
  const preferenceKey = `restaurant-order-sound:${businessId}`;
  const [preference, setPreference] = useState(() => {
    try { return localStorage.getItem(preferenceKey); } catch { return null; }
  });
  const [unlocked, setUnlocked] = useState(false);
  const soundButton = useRef<HTMLButtonElement>(null);
  const waitingOrder = useRef(false);
  const soundOn = preference === "on" || (preference !== "off" && !!configuredTone);
  const playing = soundOn && unlocked;
  const unlockAudio = useCallback(async () => {
    const context = audio.current ??= new AudioContext();
    if (context.state !== "running") await context.resume();
    if (audio.current !== context) return null;
    if (context.state !== "running") throw new Error("Audio context is suspended");
    setUnlocked(true);
    return context;
  }, []);

  useEffect(() => {
    if (!soundOn) return;
    const unlockOnInteraction = (event: Event) => {
      if (event.target instanceof Node && soundButton.current?.contains(event.target)) return;
      if (audio.current?.state === "running") return;
      void unlockAudio().then((context) => {
        if (context && waitingOrder.current) {
          waitingOrder.current = false;
          playOrderSound(context, tone);
        }
      }).catch(() => {});
    };
    document.addEventListener("pointerup", unlockOnInteraction);
    document.addEventListener("keydown", unlockOnInteraction);
    return () => {
      document.removeEventListener("pointerup", unlockOnInteraction);
      document.removeEventListener("keydown", unlockOnInteraction);
    };
  }, [soundOn, tone, unlockAudio]);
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
    if (soundOn) {
      if (audio.current?.state === "running") playOrderSound(audio.current, tone);
      else waitingOrder.current = true;
    }
  }, [orders, onView, soundOn, t, tone]);

  const toggleSound = async () => {
    const value = playing ? "off" : "on";
    if (value === "on") {
      try {
        const context = await unlockAudio();
        if (!context) return;
        playOrderSound(context, tone);
      } catch {
        toast.info(t("restaurantOrderAlert.unavailable"));
        return;
      }
    }
    waitingOrder.current = false;
    setPreference(value);
    try { localStorage.setItem(preferenceKey, value); } catch { /* Device storage is optional. */ }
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

  const Icon = playing ? BellRing : Bell;
  return <div className="min-w-0 space-y-1">
    <Button ref={soundButton} type="button" variant="outline" size="sm" className="h-auto min-h-9 w-full min-w-0 justify-start gap-2 px-2 py-2 text-left"
      aria-pressed={playing} onClick={() => void toggleSound()}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 whitespace-normal break-words">{t(playing ? "restaurantOrderAlert.disable" : "restaurantOrderAlert.enable")}</span>
    </Button>
    <Button type="button" variant="ghost" size="sm" className="h-auto min-h-9 w-full min-w-0 justify-start whitespace-normal break-words px-2 py-2 text-left"
      disabled={testing} onClick={() => void testNotification()}>
      {t(testing ? "restaurantOrderAlert.testing" : "restaurantOrderAlert.test")}
    </Button>
  </div>;
}
