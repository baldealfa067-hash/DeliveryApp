import { useEffect, useState } from "react";

const businessDateFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Africa/Bissau", year: "numeric", month: "2-digit", day: "2-digit",
});

export const todayInBissau = () => businessDateFormat.format(new Date(Date.now() - 8 * 60 * 60 * 1000));

export function useRestaurantBusinessDay() {
  const [day, setDay] = useState(todayInBissau);
  useEffect(() => {
    const refresh = () => setDay(todayInBissau());
    const interval = window.setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return day;
}
