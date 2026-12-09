import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export const preparationSettingsKey = "restaurant-preparation-settings";

export function useRestaurantPreparationSettings(businessId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: [preparationSettingsKey, businessId],
    enabled: !!businessId && enabled,
    refetchInterval: 15_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_preparation_settings", { p_business_id: businessId! });
      if (error) throw error;
      return data[0];
    },
  });
}
