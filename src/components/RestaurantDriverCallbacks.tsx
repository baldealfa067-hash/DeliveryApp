import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Phone } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useReofferDelivery } from "@/hooks/useOrders";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";

interface CallbackList {
  expired: boolean;
  expires_at: string;
  drivers: { id: string; name: string }[];
}
interface PreparedCall { phone: string; expires_at: string }

export function RestaurantDriverCallbacks({ orderId }: { orderId: string }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const retryDelivery = useReofferDelivery();
  const queryKey = ["restaurant-driver-callbacks", user?.id, orderId] as const;
  const [call, setCall] = useState<(PreparedCall & { driverId: string; actor: string }) | null>(null);
  const list = useQuery({
    queryKey, enabled: !!user, gcTime: 0, refetchInterval: (query) => query.state.data ? 5000 : false, retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_driver_callbacks", { p_order_id: orderId });
      if (error) throw error;
      return data as unknown as CallbackList | null;
    },
  });
  const prepare = useMutation({
    gcTime: 0,
    mutationFn: async ({ driverId, actor }: { driverId: string; actor: string }) => {
      setCall(null);
      const { data, error } = await supabase.rpc("prepare_restaurant_driver_callback", {
        p_order_id: orderId, p_driver_id: driverId,
      });
      if (error) throw error;
      const result = data as unknown as PreparedCall;
      if (!result || !/^\+?\d{7,15}$/.test(result.phone)) throw new Error("Invalid phone");
      return { ...result, driverId, actor };
    },
    onSuccess: setCall,
    onSettled: () => { void qc.invalidateQueries({ queryKey }); },
  });
  if (!user || list.isError || !list.data) return null;
  const expired = list.data.expired || Date.parse(list.data.expires_at) <= Date.now();
  return (
    <section className="space-y-2 rounded-lg border p-3" aria-label={t("driverCallbacks.title")}>
      <h3 className="text-sm font-semibold">{t("driverCallbacks.title")}</h3>
      <p className="text-sm text-muted-foreground">
        {t(expired ? "driverCallbacks.expired" : "driverCallbacks.hint")}
      </p>
      {expired && (
        <Button type="button" size="sm" variant="outline" disabled={retryDelivery.isPending}
          onClick={() => retryDelivery.mutate(orderId, {
            onSuccess: () => { setCall(null); void qc.invalidateQueries({ queryKey }); },
          })}>
          {t("orderManagement.reoffer")}
        </Button>
      )}
      {retryDelivery.isError && expired && <p role="alert" className="text-sm text-destructive">{t("common.error")}</p>}
      {!expired && list.data.drivers.length === 0 && (
        <p className="text-sm">{t("driverCallbacks.empty")}</p>
      )}
      {!expired && list.data.drivers.map((driver) => (
        <div key={driver.id} className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm">{driver.name}</span>
          {call?.driverId === driver.id && call.actor === user.id && Date.parse(call.expires_at) > Date.now() ? (
            <Button asChild size="sm">
              <a href={`tel:${call.phone}`}><Phone className="mr-2 h-4 w-4" />{t("driverCallbacks.call")} {call.phone}</a>
            </Button>
          ) : (
            <Button type="button" size="sm" variant="outline" disabled={prepare.isPending}
              onClick={() => prepare.mutate({ driverId: driver.id, actor: user.id })}>
              {t("driverCallbacks.prepare")}
            </Button>
          )}
        </div>
      ))}
      {prepare.isError && !expired && <p className="text-sm text-destructive" role="alert">{t("driverCallbacks.failed")}</p>}
    </section>
  );
}
