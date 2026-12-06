import { createContext, useContext } from "react";
import { itudooUrl, type RestaurantPrintIdentity } from "@/lib/restaurantPrint";

export const RestaurantPrintContext = createContext<RestaurantPrintIdentity>({});

export function useRestaurantPrint() {
  const business = useContext(RestaurantPrintContext);
  return { business, customerUrl: business.id ? `${itudooUrl}/loja/${encodeURIComponent(business.id)}` : itudooUrl };
}
