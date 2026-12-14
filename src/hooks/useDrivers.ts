import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface Driver {
  id: string;
  user_id: string;
  fleet_id: string | null;
  name: string;
  phone: string;
  vehicle_type: string;
  is_available: boolean;
  current_lat: number | null;
  current_lng: number | null;
  created_at: string;
}

export interface Delivery {
  restaurant_pickup: boolean;
  id: string;
  order_id: string;
  order_number?: number;
  restaurant_name?: string;
  restaurant_phone?: string;
  restaurant_address?: string;
  customer_name?: string;
  customer_phone?: string;
  customer_address?: string;
  distance_km: number | null;
  delivery_fee: number;
  /** Valor da COMIDA. §28: em dinheiro, o motorista recebe comida+entrega do
   *  cliente e deve a comida ao restaurante — precisa dos dois números. */
  order_total: number | null;
  items: Array<{ name: string; price: number; qty: number }> | null;
  payment_method: string;
  payment_status: string;
  status: string;
  accepted_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  created_at: string;
  restaurant_lat: number | null;
  restaurant_lng: number | null;
  customer_lat: number | null;
  customer_lng: number | null;
  voice_note_url: string | null;
  /** Fase 7.3 — indicação de voz da RECOLHA (§21). Só existe em envios. */
  pickup_voice_note_url?: string | null;
  /** Indicação de voz do RESTAURANTE, do perfil dele — a mesma em todos os
   *  pedidos daquela loja. O servidor só a devolve enquanto a entrega está por
   *  concluir, para bater certo com o que a policy do bucket deixa abrir. */
  restaurant_voice_note_url?: string | null;
}

export interface AvailableDelivery {
  offer_expires_at: string;
  id: string;
  order_id: string;
  restaurant_name: string;
  restaurant_address: string | null;
  customer_address: string | null;
  distance_km: number | null;
  delivery_fee: number;
  /** Valor da COMIDA. §28: em dinheiro, o motorista recebe comida+entrega do
   *  cliente e deve a comida ao restaurante — precisa dos dois números. */
  order_total: number | null;
  items: Array<{ name: string; price: number; qty: number }> | null;
  payment_method: string;
  payment_status: string;
  created_at: string;
  restaurant_lat: number | null;
  restaurant_lng: number | null;
  voice_note_url: string | null;
  /** Fase 7.3 — indicação de voz da RECOLHA (§21). Só existe em envios. */
  pickup_voice_note_url?: string | null;
}

export interface TrackingPoint {
  lat: number;
  lng: number;
  status: string;
  created_at: string;
}

export const useRegisterDriver = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { name: string; phone: string; vehicleType?: string }) => {
      const { data, error } = await supabase.rpc("register_as_driver", {
        p_name: params.name,
        p_phone: params.phone,
        p_vehicle_type: params.vehicleType ?? "moto",
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["driver"] });
    },
  });
};

export const useDriverProfile = (userId: string | null) =>
  useQuery({
    queryKey: ["driver", userId],
    queryFn: async (): Promise<Driver | null> => {
      if (!userId) return null;
      const { data, error } = await supabase
        .from("drivers")
        .select("*")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return data as Driver | null;
    },
    enabled: !!userId,
  });

export const useToggleAvailability = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("toggle_driver_availability");
      if (error) throw error;
      return data as boolean;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["driver"] });
    },
  });
};

export const useUpdateDriverLocation = () =>
  useMutation({
    mutationFn: async (params: { lat: number; lng: number }) => {
      const { error } = await supabase.rpc("update_driver_location", {
        p_lat: params.lat,
        p_lng: params.lng,
      });
      if (error) throw error;
    },
  });

export const useAvailableDeliveries = (driverId: string | null) =>
  useQuery({
    queryKey: ["available-deliveries", driverId],
    queryFn: async (): Promise<AvailableDelivery[]> => {
      const { data, error } = await supabase.rpc("get_available_deliveries");
      if (error) throw error;
      return (data ?? []) as AvailableDelivery[];
    },
    refetchInterval: driverId ? 5000 : false,
    enabled: !!driverId,
  });

export const useMyDeliveries = (enabled: boolean = true) =>
  useQuery({
    queryKey: ["my-deliveries"],
    queryFn: async (): Promise<Delivery[]> => {
      const { data, error } = await supabase.rpc("get_my_deliveries_with_pickup_policy");
      if (error) throw error;
      return (data ?? []) as unknown as Delivery[];
    },
    refetchInterval: enabled ? 5000 : false,
    enabled,
  });

export const useAcceptDelivery = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (deliveryId: string) => {
      const { error } = await supabase.rpc("accept_delivery", {
        p_delivery_id: deliveryId,
      });
      if (error) throw error;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["available-deliveries"] });
      qc.invalidateQueries({ queryKey: ["my-deliveries"] });
    },
  });
};

export const useDeclineDelivery = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (deliveryId: string) => {
      const { error } = await supabase.rpc("decline_delivery", { p_delivery_id: deliveryId });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["available-deliveries"] }),
  });
};

export const useConfirmRestaurantPickup = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (deliveryId: string) => {
      const { error } = await supabase.rpc("confirm_restaurant_pickup", { p_delivery_id: deliveryId });
      if (error) throw new Error(error.message);
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["my-deliveries"] }),
        qc.invalidateQueries({ queryKey: ["customer-orders"] }),
        qc.invalidateQueries({ queryKey: ["prova-entrega"] }),
      ]);
    },
  });
};

export const usePickupDelivery = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (deliveryId: string) => {
      const { error } = await supabase.rpc("pickup_delivery", {
        p_delivery_id: deliveryId,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-deliveries"] });
    },
  });
};

export const useCompleteDelivery = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (deliveryId: string) => {
      const { error } = await supabase.rpc("complete_delivery", {
        p_delivery_id: deliveryId,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-deliveries"] });
    },
  });
};

export const useCreateDelivery = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      orderId: string;
      restaurantLat: number;
      restaurantLng: number;
      restaurantAddress: string;
      customerLat: number;
      customerLng: number;
      customerAddress: string;
      distanceKm?: number;
    }) => {
      const { data, error } = await supabase.rpc("create_delivery", {
        p_order_id: params.orderId,
        p_restaurant_lat: params.restaurantLat,
        p_restaurant_lng: params.restaurantLng,
        p_restaurant_address: params.restaurantAddress,
        p_customer_lat: params.customerLat,
        p_customer_lng: params.customerLng,
        p_customer_address: params.customerAddress,
        p_distance_km: params.distanceKm ?? null,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["delivery-orders"] });
    },
  });
};

export const useDeliveryTracking = (deliveryId: string | null) =>
  useQuery({
    queryKey: ["delivery-tracking", deliveryId],
    queryFn: async (): Promise<TrackingPoint[]> => {
      if (!deliveryId) return [];
      const { data, error } = await supabase.rpc("get_delivery_tracking", {
        p_delivery_id: deliveryId,
      });
      if (error) throw error;
      return (data ?? []) as TrackingPoint[];
    },
    enabled: !!deliveryId,
    refetchInterval: 3000,
  });

export interface DeliveryProof {
  id: string;
  delivery_id: string;
  order_id: string;
  driver_id: string;
  photo_url: string | null;
  qr_validated: boolean;
  validated_at: string | null;
  created_at: string;
}

export const useSubmitDeliveryPhoto = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { deliveryId: string; stage: "pickup" | "delivery"; photo: string }) => {
      const { error } = await supabase.rpc("submit_gps_delivery_photo", {
        p_delivery_id: params.deliveryId,
        p_stage: params.stage,
        p_photo: params.photo,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["my-deliveries"] }),
        qc.invalidateQueries({ queryKey: ["available-deliveries"] }),
        qc.invalidateQueries({ queryKey: ["driver-delivery-stats"] }),
        qc.invalidateQueries({ queryKey: ["driver-daily-stats"] }),
        qc.invalidateQueries({ queryKey: ["customer-orders"] }),
        qc.invalidateQueries({ queryKey: ["prova-entrega"] }),
      ]);
    },
  });
};

export const useValidateDeliveryQR = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { deliveryId: string; orderId: string }) => {
      const { data, error } = await supabase.rpc("validate_delivery_qr", {
        p_delivery_id: params.deliveryId,
        p_order_id: params.orderId,
      });
      if (error) throw error;
      return data as boolean;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-deliveries"] });
      qc.invalidateQueries({ queryKey: ["delivery-proofs"] });
    },
  });
};

export const useValidateDeliveryCode = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { deliveryId: string; code: string }) => {
      const { data, error } = await supabase.rpc("validate_delivery_code", {
        p_delivery_id: params.deliveryId,
        p_code: params.code,
      });
      if (error) throw error;
      return data as boolean;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-deliveries"] });
    },
  });
};

export const useUpdateDeliveryTracking = () =>
  useMutation({
    mutationFn: async (params: {
      deliveryId: string;
      lat: number;
      lng: number;
      status?: string;
    }) => {
      const { error } = await supabase.rpc("update_delivery_tracking", {
        p_delivery_id: params.deliveryId,
        p_lat: params.lat,
        p_lng: params.lng,
        p_status: params.status ?? "em_movimento",
      });
      if (error) throw error;
    },
  });

export const useDriverRestaurantCallback = (userId?: string) => {
  const qc = useQueryClient();
  const key = ["driver-restaurant-callback", userId];
  const consent = useQuery({
    queryKey: key, enabled: !!userId, retry: false, gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_driver_restaurant_callback");
      if (error) throw error;
      return data;
    },
  });
  const change = useMutation({
    mutationFn: async (allowed: boolean) => {
      const { error } = await supabase.rpc("set_driver_restaurant_callback", { p_allowed: allowed });
      if (error) throw error;
      return allowed;
    },
    onSuccess: (allowed) => {
      qc.setQueryData(key, allowed);
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  return { allowed: consent.data, change };
};
