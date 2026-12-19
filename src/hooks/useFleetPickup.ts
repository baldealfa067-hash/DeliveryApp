import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { NovoEnvio, EnvioCriado } from "@/hooks/useSendOrder";

type Result = { data: unknown; error: { message: string } | null };
const rpc = supabase.rpc.bind(supabase) as unknown as (name: string, args?: Record<string, unknown>) => Promise<Result>;
export type FleetPickupPilot = { id: string; name: string };
type Quote = { fleet_id: string; price_cfa: number };

export function useFleetPickupPilot(userId?: string) {
  return useQuery({ queryKey: ["fleet-pickup-pilot", userId], enabled: !!userId, staleTime: 30_000, retry: false,
    queryFn: async () => {
      const r = await rpc("get_fleet_ops_pickup_fleet");
      // Feature migration may not yet be present; keep the established form unchanged.
      return r.error ? null : ((r.data as FleetPickupPilot[] | null)?.[0] ?? null);
    },
  });
}
export function useFleetPickupPrice(fleet: FleetPickupPilot | null | undefined, origin: string, dest: string) {
  return useQuery({ queryKey: ["fleet-pickup-price", fleet?.id, origin, dest], enabled: !!(fleet && origin && dest), retry: false,
    queryFn: async () => {
      if (!fleet) return null;
      const r = await rpc("get_fleet_ops_route_quote", { p_fleet: fleet.id, p_origin: origin, p_destination: dest });
      if (r.error) throw new Error(r.error.message);
      const q = (r.data as Quote[] | null)?.[0];
      return q && q.fleet_id === fleet.id && Number.isInteger(q.price_cfa) && q.price_cfa > 0
        ? { preco: q.price_cfa, fleet_name: fleet.name }
        : null;
    },
  });
}
export function useCreateFleetPickupOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ fleetId, expectedPrice, restaurant, requestKey, ...o }: NovoEnvio & { fleetId: string; expectedPrice: number; restaurant: string; requestKey?: string }) => {
      const { data, error } = await rpc(requestKey ? "create_fleet_ops_manual_pickup" : "create_fleet_ops_pickup", {
        p_fleet: fleetId, p_expected_fee: expectedPrice, p_pickup_business_name: restaurant,
        p_pickup_bairro: o.recolhaBairro, p_pickup_address: [restaurant, o.recolhaMorada].join(" - "),
        p_bairro: o.destinoBairro, p_address: o.destinoMorada, p_customer_name: o.nome, p_customer_phone: o.telefone,
        p_pickup_lat: o.recolhaLat, p_pickup_lng: o.recolhaLng,
        p_customer_lat: o.destinoLat, p_customer_lng: o.destinoLng,
        p_description: o.descricao || null,
        ...(requestKey ? {p_request_key:requestKey} : {p_pickup_voice_note_url:o.recolhaVoz,p_voice_note_url:o.destinoVoz}),
      });
      if (error) throw new Error(error.message);
      return data as EnvioCriado & { tracking_token?:string };
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["customer-orders"] }); void qc.invalidateQueries({queryKey:["fleet-ops-deliveries"]}); },
  });
}


export function useFleetPickupRuns(fleetId?:string) {
  return useQuery({queryKey:["fleet-ops-deliveries",fleetId],enabled:!!fleetId,retry:false,refetchInterval:8_000,
    queryFn:async ()=>{
      const r=await rpc("list_fleet_ops_deliveries",{p_fleet:fleetId});
      if(r.error)throw new Error(r.error.message);
      return (r.data??[]) as Array<{id:string;order_number:number;pickup:string;destination:string;status:string;driver_name:string|null;fee:number}>;
    },
  });
}

export async function claimPickup(token:string) {
  const r=await rpc("claim_fleet_ops_pickup",{p_token:token});
  if(r.error||typeof r.data!=="string")throw new Error(r.error?.message??"Link indisponível.");
  return r.data;
}
