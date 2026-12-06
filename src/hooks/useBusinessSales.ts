import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

interface SalesStats {
  today_total: number;
  today_count: number;
  week_total: number;
  week_count: number;
  month_total: number;
  month_count: number;
  avg_ticket: number;
}

interface DailySales {
  day: string;
  total: number;
  order_count: number;
}

export const useBusinessSalesStats = (businessId: string | null) =>
  useQuery<SalesStats>({
    queryKey: ["business-sales-stats", businessId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_business_sales_stats", {
        p_business_id: businessId!,
      });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      return {
        today_total: Number(row?.today_total ?? 0),
        today_count: Number(row?.today_count ?? 0),
        week_total: Number(row?.week_total ?? 0),
        week_count: Number(row?.week_count ?? 0),
        month_total: Number(row?.month_total ?? 0),
        month_count: Number(row?.month_count ?? 0),
        avg_ticket: Number(row?.avg_ticket ?? 0),
      };
    },
    enabled: !!businessId,
    staleTime: 30_000,
    refetchInterval: 30_000,
  });

export const useBusinessDailySales = (businessId: string | null, days = 7) =>
  useQuery<DailySales[]>({
    queryKey: ["business-daily-sales", businessId, days],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_business_daily_sales", {
        p_business_id: businessId!,
        p_days: days,
      });
      if (error) throw error;
      return (data as DailySales[]) ?? [];
    },
    enabled: !!businessId,
    staleTime: 30_000,
    refetchInterval: 30_000,
  });

export function getRestaurantHistoryEnd(from: string, period: "day" | "month", through?: string) {
  const end = new Date(`${through ?? from}T00:00:00Z`);
  if (through || period === "day") end.setUTCDate(end.getUTCDate() + 1);
  else end.setUTCMonth(end.getUTCMonth() + 1);
  return Number.isFinite(end.valueOf()) ? end.toISOString().slice(0, 10) : "";
}

export function useRestaurantPosSales(businessId: string, userId: string, from: string, period: "day" | "month", all: boolean, through?: string, enabled = true) {
  const until = getRestaurantHistoryEnd(from, period, through);
  return useQuery({
    queryKey: ["restaurant-pos-sales", businessId, userId, from, until, all],
    enabled: enabled && !!until && until > from && Date.parse(until) - Date.parse(from) <= 31 * 86400000,
    refetchInterval: 15000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_pos_sales", {
        p_business_id: businessId, p_from: from, p_until: until, p_all: all,
      });
      if (error) throw error;
      return data;
    },
  });
}
