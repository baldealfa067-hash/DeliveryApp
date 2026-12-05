import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export type DeliveryTariff = { enabled: boolean; pricing_mode: "neighborhood" | "road"; first_km_cfa: number; extra_km_cfa: number };

type Point = { lat: number; lng: number };
export type DeliveryRoutePoints = {
  businessId?: string | null;
  pickup?: Point | null;
  destination?: Point | null;
};

export type DeliveryPrice = {
  preco: number;
  fleet_name?: string | null;
  quoteId?: string;
  meters?: number;
  expiresAt?: string;
};

export const useDeliveryTariff = () => useQuery({
  queryKey: ["delivery-tariff"],
  staleTime: 15_000,
  queryFn: async () => {
    const { data, error } = await supabase.rpc("get_delivery_tariff");
    if (error) throw error;
    return data as DeliveryTariff;
  },
});

export function useDeliveryPricing(bairro: string | null, points?: DeliveryRoutePoints) {
  const { user } = useAuth();
  const tariff = useDeliveryTariff();
  const byRoad = tariff.data?.pricing_mode === "road";
  const { businessId, pickup, destination } = points ?? {};
  const routeKey = JSON.stringify([user?.id, bairro, businessId, pickup?.lat, pickup?.lng,
    destination?.lat, destination?.lng]);
  const [displayed, setDisplayed] = useState<{ key: string; id: string; fee: number; needsConfirmation: boolean }>();
  const canQuote = !!bairro && !!user && !!tariff.data && (!byRoad || !!(destination && (businessId || pickup)));
  const price = useQuery({
    queryKey: ["delivery-price", byRoad, routeKey],
    enabled: canQuote,
    retry: false,
    staleTime: byRoad ? 240_000 : 15_000,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => {
      const expiry = query.state.data?.expiresAt;
      return byRoad && canQuote && expiry && query.state.status === "success"
        ? Math.max(1000, Date.parse(expiry) - Date.now() + 100)
        : false;
    },
    queryFn: async (): Promise<DeliveryPrice | null> => {
      if (!canQuote || !bairro) return null;
      if (byRoad && destination) {
        const { data, error } = await supabase.rpc("quote_delivery_by_road", {
          p_business_id: businessId ?? null, p_bairro: bairro,
          p_pickup_lat: pickup?.lat ?? null, p_pickup_lng: pickup?.lng ?? null,
          p_destination_lat: destination.lat, p_destination_lng: destination.lng,
        });
        if (error) throw error;
        const result = data as DeliveryPrice | { error: string } | null;
        if (!result) throw new Error("route_unavailable");
        if ("error" in result) throw new Error(result.error);
        if (!result.quoteId || !Number.isFinite(result.preco) || result.preco <= 0 ||
          !Number.isFinite(Date.parse(result.expiresAt ?? ""))) {
          throw new Error("route_unavailable");
        }
        return result;
      }
      const { data, error } = await supabase.rpc("get_delivery_price", { p_bairro: bairro });
      if (error) throw error;
      return data?.[0] ?? null;
    },
  });
  const quoteId = price.data?.quoteId;
  const fee = price.data?.preco;
  const priceChanged = !!(quoteId && displayed?.key === routeKey &&
    (displayed.needsConfirmation || (displayed.id !== quoteId && displayed.fee !== fee)));
  useEffect(() => {
    if (!quoteId || fee == null) return;
    setDisplayed((last) => {
      if (last?.key === routeKey && last.id === quoteId) return last;
      return {
        key: routeKey, id: quoteId, fee,
        needsConfirmation: last?.key === routeKey && (last.needsConfirmation || last.fee !== fee),
      };
    });
  }, [routeKey, quoteId, fee]);

  return {
    ...price, byRoad, canQuote, priceChanged,
    refreshTariff: tariff.refetch,
    confirmPrice: () => {
      if (quoteId && fee != null) setDisplayed({ key: routeKey, id: quoteId, fee, needsConfirmation: false });
    },
    tariffPending: !tariff.data, isError: tariff.isError || price.isError,
    refetch: tariff.isError ? tariff.refetch : price.refetch,
  };
}

export const deliveryQuoteExpired = (price?: DeliveryPrice | null) =>
  Boolean(price?.expiresAt && Date.parse(price.expiresAt) <= Date.now());
