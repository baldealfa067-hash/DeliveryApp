import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRestaurantBusinessDay } from "@/hooks/useRestaurantBusinessDay";
import { formatCFA } from "@/lib/format";
import { preparationSettingsKey, useRestaurantPreparationSettings } from "@/hooks/useRestaurantPreparationSettings";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

type Station = "kitchen" | "bar";
type Item = Database["public"]["Functions"]["get_restaurant_preparation_items"]["Returns"][number];
const stations = ["kitchen", "bar"] as const;
const itemsKey = "restaurant-preparation-items";
function usePreparationItems(businessId: string, station?: Station, orderId?: string) {
  return useQuery({
    queryKey: [itemsKey, businessId, station, orderId],
    refetchInterval: 5_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_preparation_items", {
        p_business_id: businessId, p_station: station, p_order_id: orderId,
      });
      if (error) throw error;
      return data;
    },
  });
}

export function RestaurantPreparationSettings({ businessId }: { businessId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [routingOpen, setRoutingOpen] = useState(false);
  const settings = useRestaurantPreparationSettings(businessId, true);
  const menu = useQuery({
    queryKey: ["restaurant-preparation-routing", businessId],
    enabled: routingOpen,
    queryFn: async () => {
      const { data, error } = await supabase.from("menu_items").select("id,name,preparation_station")
        .eq("business_id", businessId).order("name").order("id");
      if (error) throw error;
      return data;
    },
  });
  const saveStation = useMutation({
    mutationFn: async ({ station, enabled }: { station: Station; enabled: boolean }) => {
      const { error } = await supabase.rpc("set_restaurant_preparation_station", {
        p_business_id: businessId, p_station: station, p_enabled: enabled,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: [preparationSettingsKey, businessId] });
      await qc.invalidateQueries({ queryKey: [itemsKey, businessId] });
      await qc.invalidateQueries({ queryKey: ["restaurant-preparation-history", businessId] });
    },
    onError: (error) => toast.error(error.message),
  });
  const saveRoute = useMutation({
    mutationFn: async ({ itemId, station }: { itemId: string; station: Station }) => {
      const { error } = await supabase.from("menu_items").update({ preparation_station: station })
        .eq("business_id", businessId).eq("id", itemId).select("id").single();
      if (error) throw error;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["restaurant-preparation-routing", businessId] });
      await qc.invalidateQueries({ queryKey: [itemsKey, businessId] });
    },
    onError: (error) => toast.error(error.message),
  });

  return <section className="max-w-3xl space-y-3 rounded-xl border bg-card p-4">
    <h2 className="text-xl font-semibold">{t("restaurantPreparation.settings")}</h2>
    {settings.isPending && <p role="status">{t("admin.loading")}</p>}
    {settings.isError && <Button variant="outline" onClick={() => void settings.refetch()}>{t("common.tryAgain")}</Button>}
    {settings.data && <div className="flex flex-wrap gap-4">
      {stations.map((station) => <label key={station} className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={settings.data[station]} disabled={saveStation.isPending}
          onChange={(event) => saveStation.mutate({ station, enabled: event.target.checked })} />
        {t(station === "kitchen" ? "restaurantPreparation.enableKitchen" : "restaurantPreparation.enableBar")}
      </label>)}
    </div>}
    <details onToggle={(event) => setRoutingOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-medium">{t("restaurantPreparation.routing")}</summary>
      <p className="mt-2 text-xs text-muted-foreground">{t("restaurantPreparation.routingHint")}</p>
      {routingOpen && menu.isPending && <p role="status">{t("admin.loading")}</p>}
      {menu.isError && <Button variant="outline" onClick={() => void menu.refetch()}>{t("common.tryAgain")}</Button>}
      <div className="mt-2 max-h-80 divide-y overflow-y-auto">
        {menu.data?.map((item) => <label key={item.id} className="flex items-center justify-between gap-3 py-2 text-sm">
          <span className="break-words">{item.name}</span>
          <select className="h-10 rounded-md border bg-background px-2" value={item.preparation_station} disabled={saveRoute.isPending}
            onChange={(event) => saveRoute.mutate({ itemId: item.id, station: event.target.value as Station })}>
            {stations.map((station) => <option key={station} value={station}>{t(`restaurantPreparation.${station}`)}</option>)}
          </select>
        </label>)}
      </div>
    </details>
  </section>;
}

export function RestaurantPreparationBoard({ businessId, station }: { businessId: string; station: Station }) {
  const { t } = useTranslation();
  const [showHistory, setShowHistory] = useState(false);
  return <section className="min-w-0 space-y-4">
    <h2 className="text-2xl font-semibold">{t(`restaurantPreparation.${station}`)}</h2>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant={showHistory ? "outline" : "default"} aria-pressed={!showHistory}
        onClick={() => setShowHistory(false)}>{t("restaurantPreparation.queue")}</Button>
      <Button type="button" variant={showHistory ? "default" : "outline"} aria-pressed={showHistory}
        onClick={() => setShowHistory(true)}>{t("restaurantPreparation.history")}</Button>
    </div>
    {showHistory
      ? <RestaurantPreparationHistory businessId={businessId} station={station} />
      : <RestaurantPreparationQueue businessId={businessId} station={station} />}
  </section>;
}

function RestaurantPreparationQueue({ businessId, station }: { businessId: string; station: Station }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const queue = usePreparationItems(businessId, station);
  const mark = useMutation({
    mutationFn: async (item: Item) => {
      const { error } = await supabase.rpc("set_restaurant_preparation_item_ready", {
        p_business_id: businessId, p_order_id: item.order_id, p_station: station,
        p_line_key: item.line_key, p_ready: !item.ready,
      });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [itemsKey, businessId] }),
    onError: (error) => toast.error(error.message),
  });
  const tickets = new Map<string, Item[]>();
  for (const item of queue.data ?? []) {
    const ticket = tickets.get(item.order_id);
    if (ticket) ticket.push(item);
    else tickets.set(item.order_id, [item]);
  }
  const queued = [...tickets.values()];
  const ready = queued.filter((ticket) => ticket.every((item) => item.ready));
  const pending = queued.filter((ticket) => ticket.some((item) => !item.ready));

  const renderTicket = (ticket: Item[]) => {
    const first = ticket[0];
    const subtotal = ticket.every((item) => item.unit_price != null)
      ? ticket.reduce((amount, item) => amount + item.quantity * (item.unit_price ?? 0), 0) : null;
    return <article key={first.order_id} className="rounded-xl border bg-card p-4">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
        <h3 className="font-semibold">#{first.order_number}{first.table_number != null
          && ` · ${t("manualOrder.table", { number: first.table_number })}`}</h3>
        <div className="flex flex-wrap items-center gap-2">
          <time className="text-sm text-muted-foreground" dateTime={first.created_at}>
            {new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Bissau" })
              .format(new Date(first.created_at))}
          </time>
          {subtotal != null && <strong className="text-sm">{formatCFA(subtotal)}</strong>}
        </div>
      </header>
      <ul className="divide-y">
        {ticket.map((item) => <li key={item.line_key} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <PreparationItemPrice item={item} />
          <Button size="sm" variant={item.ready ? "outline" : "default"} disabled={mark.isPending || queue.isError}
            aria-label={t(item.ready ? "restaurantPreparation.undoItem" : "restaurantPreparation.finishItem", { name: item.item_name })}
            onClick={() => mark.mutate(item)}>
            {t(item.ready ? "restaurantPreparation.undo" : "restaurantPreparation.markReady")}
          </Button>
        </li>)}
      </ul>
    </article>;
  };

  return <div className="min-w-0 space-y-4">
    {queue.isPending && <p role="status">{t("admin.loading")}</p>}
    {queue.isError && <Button variant="outline" onClick={() => void queue.refetch()}>{t("common.tryAgain")}</Button>}
    {queue.isSuccess && !pending.length && <p className="text-sm text-muted-foreground">{t("restaurantPreparation.empty")}</p>}
    <div className="grid gap-3 lg:grid-cols-2">{pending.map(renderTicket)}</div>
    {!!ready.length && <details>
      <summary className="cursor-pointer font-medium">{t("restaurantPreparation.prepared")} ({ready.length})</summary>
      <div className="mt-2 grid gap-3 lg:grid-cols-2">{ready.map(renderTicket)}</div>
    </details>}
  </div>;
}

function PreparationItemPrice({ item }: { item: Pick<Item, "item_name" | "quantity" | "unit_price"> }) {
  const { t } = useTranslation();
  return <span className="min-w-0 break-words">
    <strong>{item.quantity} ×</strong> {item.item_name}
    <span className="block text-xs text-muted-foreground">
      {item.unit_price != null ? t("restaurantPreparation.priceEach", { price: formatCFA(item.unit_price) })
        : t("restaurantPreparation.priceUnavailable")}
    </span>
  </span>;
}

const historyPageSize = 30;

function RestaurantPreparationHistory({ businessId, station }: { businessId: string; station: Station }) {
  const { t, i18n } = useTranslation();
  const today = useRestaurantBusinessDay();
  const [date, setDate] = useState("");
  const [page, setPage] = useState(0);
  const day = date || today;
  const offset = page * historyPageSize;
  const history = useQuery({
    queryKey: ["restaurant-preparation-history", businessId, station, day, offset],
    enabled: day <= today,
    refetchInterval: day === today ? 30_000 : false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_restaurant_preparation_history", {
        p_business_id: businessId, p_station: station, p_day: day, p_offset: offset,
      });
      if (error) throw error;
      return data;
    },
  });
  const dateTime = new Intl.DateTimeFormat(i18n.language, {
    hour: "2-digit", minute: "2-digit", timeZone: "Africa/Bissau",
  });
  const data = history.data;
  return <section className="space-y-4">
    <label className="block max-w-52 space-y-1 text-sm">{t("cashier.day")}
      <Input type="date" max={today} value={day} onChange={(event) => { setDate(event.target.value); setPage(0); }} />
    </label>
    {day > today && <p role="alert" className="text-sm">{t("restaurantOps.invalidDates")}</p>}
    {day <= today && history.isPending && <p role="status">{t("admin.loading")}</p>}
    {history.isError && <Button variant="outline" onClick={() => void history.refetch()}>{t("common.tryAgain")}</Button>}
    {data && <>
      <dl className="grid gap-2 sm:grid-cols-3">
        {[
          [t("restaurantPreparation.totalSold"), formatCFA(data.total_sold)],
          [t("restaurantPreparation.soldOrders"), data.sold_orders],
          [t("restaurantPreparation.soldUnits"), data.sold_units],
        ].map(([label, value]) => <div key={label} className="rounded-lg border bg-card p-3">
          <dt className="text-sm text-muted-foreground">{label}</dt><dd className="text-lg font-semibold">{value}</dd>
        </div>)}
      </dl>
      {data.missing_prices > 0 && <p className="text-sm text-muted-foreground">{t("restaurantPreparation.missingPrices")}</p>}
      {data.ticket_count === 0 && <p className="text-sm text-muted-foreground">{t("restaurantPreparation.noHistory")}</p>}
      <div className="grid gap-3 lg:grid-cols-2">
        {data.orders.map((order) => <article key={order.order_id} className="space-y-2 rounded-xl border bg-card p-4">
          <header className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-semibold">#{order.order_number}{order.table_number != null
                && ` · ${t("manualOrder.table", { number: order.table_number })}`}</h3>
              <time className="text-sm text-muted-foreground" dateTime={order.finished_at}>{dateTime.format(new Date(order.finished_at))}</time>
            </div>
            <span className="text-sm font-semibold">{order.status === "cancelado"
              ? t("orderStatus.cancelado") : formatCFA(order.order_value)}</span>
          </header>
          <ul className="divide-y border-t text-sm">
            {order.items.map((item) => <li key={item.line_key} className="flex justify-between gap-2 py-2">
              <PreparationItemPrice item={item} />
              {item.unit_price != null && <span className="shrink-0">{formatCFA(item.quantity * item.unit_price)}</span>}
            </li>)}
          </ul>
        </article>)}
      </div>
      {(page > 0 || data.ticket_count > historyPageSize) && <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>{t("pagination.prev")}</Button>
        <Button variant="outline" disabled={offset + historyPageSize >= data.ticket_count}
          onClick={() => setPage(page + 1)}>{t("pagination.next")}</Button>
      </div>}
    </>}
  </section>;
}

export function RestaurantOrderPreparation({ businessId, orderId }: { businessId: string; orderId: string }) {
  const { t } = useTranslation();
  const report = usePreparationItems(businessId, undefined, orderId);
  if (report.isError) return <Button variant="outline" size="sm" onClick={() => void report.refetch()}>
    {t("restaurantPreparation.retry")}
  </Button>;
  if (!report.data?.length) return null;
  return <ul className="flex flex-wrap gap-2">
    {stations.map((station) => {
      const items = report.data.filter((item) => item.station === station);
      if (!items.length) return null;
      const readyCount = items.filter((item) => item.ready).length;
      return <li key={station} className="rounded-md bg-muted px-2 py-1 text-xs">
        {t(`restaurantPreparation.${station}`)} · {t("restaurantPreparation.progress", { ready: readyCount, total: items.length })}
      </li>;
    })}
  </ul>;
}
