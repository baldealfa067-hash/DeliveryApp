import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export const restaurantOrderSoundKey = (businessId: string) => ["restaurant-order-sound", businessId];

export function useRestaurantOrderSound(businessId: string) {
  return useQuery({
    queryKey: restaurantOrderSoundKey(businessId),
    refetchInterval: 15000,
    queryFn: async () => {
      const { data, error } = await supabase.from("restaurant_order_sound_settings")
        .select("tone").eq("business_id", businessId).maybeSingle();
      if (error) throw error;
      return data?.tone ?? null;
    },
  });
}
