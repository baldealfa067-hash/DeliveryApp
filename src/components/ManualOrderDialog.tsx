import { useRestaurantTables } from "@/components/RestaurantTables";
import { DeliveryQuoteStatus } from "@/components/DeliveryQuoteStatus";
import { deliveryQuoteExpired } from "@/hooks/useDeliveryTariff";
import { lazy, Suspense, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient, onlineManager } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Minus, Plus, Search, ShoppingBag, Utensils } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { OrderTotals } from "@/components/OrderTotals";
import { useBairros } from "@/hooks/useBairros";
import { useDeliveryPrice } from "@/hooks/useFleet";
import { searchKey } from "@/lib/searchKey";
import { formatCFA } from "@/lib/format";
import { useBusinessOrders, type Order } from "@/hooks/useOrders";
import { openTableAccounts } from "@/lib/restaurantTableAccounts";
import { savePosOrder, submitPosOrder, type QueuedPosOrder } from "@/lib/restaurantPosQueue";
import type { GeoPosition } from "@/hooks/useGeolocation";

const DeliveryLocationMap = lazy(() => import("@/components/DeliveryLocationMap"));

/**
 * Lançar um pedido que não veio pela aplicação — telefone ou balcão (Fase 2.4).
 *
 * O ecrã mostra um total, mas esse total é só uma PRÉ-VISUALIZAÇÃO. Quem manda
 * é `create_manual_order`, que volta a somar a partir do menu e ignora qualquer
 * preço vindo daqui (§46, §83). Se os dois discordarem — porque alguém mexeu no
 * preço entretanto — é o do servidor que fica, e é o correcto.
 *
 * Só aparecem artigos `is_orderable`: ligados pelo dono E com stock. Deixar
 * lançar um prato esgotado só levava a RPC a recusar depois de tudo preenchido.
 *
 * Com entrega, o bairro é ESCOLHIDO da mesma lista do checkout, nunca escrito
 * (2026-09-27). Texto livre gravou "cupilum" em vez de "Cupelum": nenhuma frota,
 * nenhuma taxa, pedido parado. A taxa mostrada vem de `get_delivery_price`, a
 * mesma função que `create_manual_order` e `create_order` usam — e o servidor
 * recusa um bairro sem frota em vez de gravar um pedido que ninguém entrega.
 */
interface ItemMenu {
  id: string;
  name: string;
  price: number;
  is_orderable: boolean;
  track_stock: boolean;
  stock_qty: number | null;
  category_id: string | null;
  photo_url: string | null;
}

const rpc = supabase.rpc.bind(supabase) as unknown as (
  fn: string, args?: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>;

export const ManualOrderDialog = ({ businessId, pickupConfigured, onConfigurePickup, previousOrder, embedded = false, offlineOperatorId, onCreated }: {
  businessId: string;
  pickupConfigured: boolean;
  embedded?: boolean;
  offlineOperatorId?: string;
  onCreated?: (order: { id: string; payNow: boolean }) => void;
  onConfigurePickup?: () => void;
  previousOrder?: Pick<Order, "id" | "order_number" | "customer_name" | "customer_phone" | "table_number">;
}) => {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const online = useSyncExternalStore(onlineManager.subscribe, () => onlineManager.isOnline());
  const [aberto, setAberto] = useState(false);
  const visible = embedded || aberto;
  const [draftOpen, setDraftOpen] = useState(false);
  const [category, setCategory] = useState("");
  const [pesquisa, setPesquisa] = useState("");
  const [quantidades, setQuantidades] = useState<Record<string, number>>({});
  const [ofertas, setOfertas] = useState<Record<string, { qty: number; reason: string }>>({});
  const [nome, setNome] = useState(previousOrder?.customer_name ?? "");
  const [telefone, setTelefone] = useState(previousOrder?.customer_phone ?? "");
  const [conta, setConta] = useState("");
  const [mesa, setMesa] = useState(previousOrder?.table_number?.toString() ?? "");
  const [modo, setModo] = useState<"comer_no_local" | "para_levar" | "entrega">("comer_no_local");
  const tables = useRestaurantTables(visible && modo === "comer_no_local" && !previousOrder ? businessId : null);
  const numeroMesa = Number(mesa);
  const waiting = mesa === "waiting";
  const pickedTable = tables.data?.find((entry) => entry.table_number === numeroMesa);
  const needsTableAccounts = modo === "comer_no_local" &&
    (pickedTable?.occupied || (offlineOperatorId && tables.data?.some((entry) => entry.occupied)));
  const { data: pedidos = [] } = useBusinessOrders(visible && !previousOrder && needsTableAccounts ? businessId : null);
  const contas = openTableAccounts(pedidos, numeroMesa);
  const mesaInvalida = modo === "comer_no_local"
    && (previousOrder ? !previousOrder.table_number : !waiting && !pickedTable);
  const contaIndisponivel = modo === "comer_no_local" && !previousOrder
    && ((!waiting && !!pickedTable?.occupied && !conta) || (!!conta && !contas.some((pedido) => pedido.id === conta)));
  const [bairro, setBairro] = useState("");
  const [morada, setMorada] = useState("");
  const [destino, setDestino] = useState<GeoPosition | null>(null);

  const { data: bairros = [] } = useBairros();
  const pricing = useDeliveryPrice(visible && modo === "entrega" ? bairro || null : null,
    { businessId, destination: pickupConfigured ? destino : null });
  const { data: precoEntrega, isLoading: aCarregarPreco } = pricing;
  const taxa = modo === "entrega" ? precoEntrega?.preco ?? null : null;
  const semFrota = modo === "entrega" && !!bairro && !aCarregarPreco && !precoEntrega && !pricing.byRoad && !pricing.tariffPending && !pricing.isError;
  const entregaIncompleta = modo === "entrega" && (!bairro || aCarregarPreco || !precoEntrega || !destino || !pickupConfigured || pricing.isError || pricing.priceChanged);

  const { data: menu = [], isPending, isError, refetch } = useQuery({
    queryKey: ["menu-para-manual", businessId],
    enabled: visible,
    gcTime: offlineOperatorId ? 12 * 60 * 60 * 1000 : undefined,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("menu_items")
        .select("id, name, price, is_orderable, track_stock, stock_qty, category_id, photo_url")
        .eq("business_id", businessId)
        .order("name");
      if (error) throw new Error(error.message);
      return (data ?? []) as ItemMenu[];
    },
  });

  const { data: categories = [] } = useQuery({
    queryKey: ["pos-menu-categories", businessId],
    enabled: embedded,
    queryFn: async () => {
      const { data, error } = await supabase.from("menu_categories").select("id,name")
        .eq("business_id", businessId).order("display_position").order("name");
      if (error) throw error;
      return data;
    },
  });
  const disponiveis = useMemo(() => menu.filter((m) => m.is_orderable), [menu]);
  const catalog = useMemo(() => disponiveis.map((item) => ({ item, searchName: searchKey(item.name) })), [disponiveis]);
  const termo = searchKey(pesquisa);
  const resultados = useMemo(() => catalog
    .filter(({ item, searchName }) => searchName.includes(termo) && (!category || item.category_id === category))
    .map(({ item }) => item), [catalog, category, termo]);
  const totalPrevisto = useMemo(
    () => disponiveis.reduce((s, m) => s + m.price * ((quantidades[m.id] ?? 0) - (ofertas[m.id]?.qty ?? 0)), 0),
    [disponiveis, quantidades, ofertas],
  );
  const nArtigos = Object.values(quantidades).reduce((s, n) => s + n, 0);

  const limpar = () => {
    setPesquisa("");
    setConta("");
    setQuantidades({});
    setOfertas({});
    setNome(previousOrder?.customer_name ?? "");
    setTelefone(previousOrder?.customer_phone ?? "");
    setMesa(previousOrder?.table_number?.toString() ?? "");
    setModo("comer_no_local"); setBairro(""); setMorada(""); setDestino(null);
  };

  const criar = useMutation({
    networkMode: offlineOperatorId ? "always" : "online",
    mutationFn: async (_payNow: boolean) => {
      if (contaIndisponivel) throw new Error(t("tableAccount.unavailable"));
      if (mesaInvalida) throw new Error(t("manualOrder.tableRequired"));
      const itens = Object.entries(quantidades).flatMap(([menu_item_id, qty]) => {
        const offer = ofertas[menu_item_id];
        const freeQty = offer?.qty ?? 0;
        return [
          { menu_item_id, qty: qty - freeQty, complimentary: false },
          { menu_item_id, qty: freeQty, complimentary: true, offer_reason: offer?.reason },
        ].filter((item) => item.qty > 0);
      });
      if (itens.length === 0) throw new Error(t("manualOrder.pickAtLeastOne"));
      if (offlineOperatorId && modo !== "entrega") {
        const order: QueuedPosOrder = {
          args: {
            p_business_id: businessId,
            p_operator_id: offlineOperatorId,
            p_request_id: crypto.randomUUID(),
            p_items: itens,
            p_consumption_option: modo,
            p_customer_name: nome || undefined,
            p_customer_phone: telefone || undefined,
            p_table_number: modo === "comer_no_local" && !waiting ? numeroMesa : undefined,
            p_account_order_id: modo === "comer_no_local" ? previousOrder?.id || conta || undefined : undefined,
          },
          itemsLabel: disponiveis.filter((item) => quantidades[item.id])
            .map((item) => `${quantidades[item.id]} × ${item.name}`).join(", "),
          createdAt: Date.now(),
        };
        try {
          savePosOrder(order);
        } catch {
          throw new Error(t("posQueue.storageError"));
        }
        return submitPosOrder(order);
      }
      if (offlineOperatorId && !online) throw new Error(t("posQueue.onlineRequired"));
      if (modo === "entrega" && deliveryQuoteExpired(precoEntrega)) {
        void pricing.refetch();
        throw new Error(t("deliveryTariff.checkPrice"));
      }
      const { data, error } = await rpc("create_manual_order", {
        p_business_id: businessId,
        p_items: itens,
        p_consumption_option: modo,
        p_customer_name: nome || null,
        p_customer_phone: telefone || null,
        p_bairro: modo === "entrega" ? bairro || null : null,
        p_address: modo === "entrega" ? morada || null : null,
        p_concluir: false,
        ...(modo === "comer_no_local" && !waiting ? { p_table_number: numeroMesa } : {}),
        ...(modo === "comer_no_local" && (previousOrder || conta) ? { p_account_order_id: previousOrder?.id ?? conta } : {}),
        ...(modo === "entrega" && precoEntrega?.quoteId ? { p_delivery_quote_id: precoEntrega.quoteId } : {}),
        p_customer_lat: modo === "entrega" ? destino?.lat ?? null : null,
        p_customer_lng: modo === "entrega" ? destino?.lng ?? null : null,
      });
      if (error) throw new Error(error.message);
      return { status: "sent" as const, orderId: data as string };
    },
    onSuccess: (result, payNow) => {
      setDraftOpen(false);
      limpar();
      setAberto(false);
      if (result.status !== "sent") {
        if (result.status === "pending") toast.info(t("posQueue.saved"));
        else toast.error(t("posQueue.review"));
        return;
      }
      onCreated?.({ id: result.orderId, payNow });
      void qc.invalidateQueries({ queryKey: ["delivery-price"] });
      void qc.invalidateQueries({ queryKey: ["business-orders", businessId] });
      void qc.invalidateQueries({ queryKey: ["restaurant-tables", businessId] });
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["business"] });
      if (offlineOperatorId) {
        void qc.invalidateQueries({ queryKey: ["restaurant-cashier-queue", businessId] });
        void qc.invalidateQueries({ queryKey: ["menu-para-manual", businessId] });
      }
      toast.success(t("manualOrder.created"));
    },
    onError: (e: Error) => {
      void qc.invalidateQueries({ queryKey: ["restaurant-tables", businessId] });
      toast.error(e.message);
    },
  });

  const mudar = (id: string, delta: number) => {
    const qty = Math.max(0, (quantidades[id] ?? 0) + delta);
    setQuantidades({ ...quantidades, [id]: qty });
    if ((ofertas[id]?.qty ?? 0) > qty) {
      setOfertas((current) => {
        const next = { ...current };
        if (qty) next[id] = { ...current[id], qty };
        else delete next[id];
        return next;
      });
    }
  };

  const renderOffer = (item: ItemMenu) => (
    <ManualItemOffer name={item.name} max={quantidades[item.id]} offer={ofertas[item.id]}
      disabled={criar.isPending} onChange={(offer) => setOfertas((current) => {
        const next = { ...current };
        if (offer) next[item.id] = offer;
        else delete next[item.id];
        return next;
      })} />
  );

  const renderItem = (m: ItemMenu) => (
    <div key={m.id} className={embedded ? "flex h-full flex-col gap-3 rounded-xl border bg-card p-3 shadow-sm" : "space-y-1"}>
      {embedded && (m.photo_url
        ? <img src={m.photo_url} alt="" loading="lazy" decoding="async" className="aspect-[4/3] w-full rounded-lg object-cover" />
        : <div className="grid aspect-[4/3] place-items-center rounded-lg bg-muted"><Utensils aria-hidden className="h-7 w-7 text-muted-foreground" /></div>)}
      <div className={embedded ? "flex flex-wrap items-center gap-2" : "flex items-center gap-2"}>
        <div className={embedded ? "w-full min-w-0 font-medium" : "min-w-0 flex-1"}>
          <p className={embedded ? "text-sm break-words" : "text-sm truncate"}>{m.name}</p>
          <p className="text-xs text-muted-foreground">
            {formatCFA(m.price)}
            {m.track_stock && ` · ${t("manualOrder.inStock", { count: m.stock_qty ?? 0 })}`}
          </p>
        </div>
        <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0"
          aria-label={`− ${m.name}`} onClick={() => mudar(m.id, -1)} disabled={!quantidades[m.id]}>
          <Minus className="h-4 w-4" />
        </Button>
        <span className="w-6 text-center text-sm tabular-nums">{quantidades[m.id] ?? 0}</span>
        <Button type="button" variant={embedded ? "default" : "outline"} size="icon" className="h-9 w-9 shrink-0 rounded-full"
          aria-label={`+ ${m.name}`} onClick={() => mudar(m.id, 1)}
          disabled={m.track_stock && (quantidades[m.id] ?? 0) >= (m.stock_qty ?? 0)}>
          <Plus className="h-4 w-4" />
        </Button>
      </div>
      {!embedded && !!quantidades[m.id] && renderOffer(m)}
    </div>
  );
  const groups = [...categories, { id: "", name: t("restaurantPos.uncategorized") }]
    .map((group) => ({
      ...group,
      items: resultados.filter((item) => group.id
        ? item.category_id === group.id
        : !categories.some((entry) => entry.id === item.category_id)),
    })).filter((group) => group.items.length);
  const draft = (
    <>
        {embedded && <>
          <h2 className="text-lg font-semibold">{t("restaurantPos.current")}</h2>
          <ul className="divide-y">
            {disponiveis.filter((item) => quantidades[item.id]).map((item) => (
              <li key={item.id} className="space-y-2 py-3 text-sm">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">{item.name}</span>
                  <span className="shrink-0">{formatCFA(item.price * (quantidades[item.id] - (ofertas[item.id]?.qty ?? 0)))}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="icon" className="h-8 w-8"
                    aria-label={t("restaurantPos.decreaseDraft", { name: item.name })}
                    disabled={criar.isPending} onClick={() => mudar(item.id, -1)}><Minus className="h-4 w-4" /></Button>
                  <span className="w-6 text-center tabular-nums">{quantidades[item.id]}</span>
                  <Button type="button" variant="outline" size="icon" className="h-8 w-8"
                    aria-label={t("restaurantPos.increaseDraft", { name: item.name })}
                    disabled={criar.isPending || (item.track_stock && quantidades[item.id] >= (item.stock_qty ?? 0))}
                    onClick={() => mudar(item.id, 1)}><Plus className="h-4 w-4" /></Button>
                </div>
                {renderOffer(item)}
              </li>
            ))}
          </ul>
        </>}
        {!previousOrder && <div className="grid grid-cols-3 gap-2">
          {([
            ["comer_no_local", "manualOrder.modeDineIn"],
            ["para_levar", "manualOrder.modeTakeaway"],
            ["entrega", "manualOrder.modeDelivery"],
          ] as const).map(([v, chave]) => (
            <Button key={v} type="button" variant={modo === v ? "default" : "outline"}
              className="h-11" onClick={() => { setModo(v); setConta(""); }}>
              {t(chave)}
            </Button>
          ))}
        </div>}

        <div className="space-y-2">
          {modo === "comer_no_local" && (previousOrder ? (
            <p className="text-sm">{t("tableAccount.addTo", { number: previousOrder.order_number })}</p>
          ) : (
            <>
              <label className="block space-y-1 text-sm">
                <span>{t("manualOrder.tableNumber")}</span>
                <select className="h-11 w-full rounded-lg border bg-background px-2" value={mesa}
                  disabled={tables.isPending || (tables.isError && !tables.data)}
                  onChange={(event) => { setMesa(event.target.value); setConta(""); }}>
                  <option value="">{t("restaurantTables.choose")}</option>
                  {tables.data?.map((entry) => <option key={entry.table_number} value={entry.table_number}>
                    {t("manualOrder.table", { number: entry.table_number })} · {t(entry.occupied ? "restaurantTables.occupied" : "restaurantTables.free")}
                  </option>)}
                  <option value="waiting">{t("restaurantTables.waiting")}</option>
                </select>
              </label>
              {tables.isError && <Button variant="outline" onClick={() => void tables.refetch()}>{t("common.tryAgain")}</Button>}
              {tables.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("restaurantTables.empty")}</p>}
              {pickedTable?.occupied && <label className="block space-y-1 text-sm">
                <span>{t("restaurantTables.occupiedHint")}</span>
                <select className="h-11 w-full rounded-lg border bg-background px-2" value={conta}
                  onChange={(event) => setConta(event.target.value)}>
                  <option value="">{t("restaurantTables.chooseAccount")}</option>
                  {contas.map((pedido) => <option key={pedido.id} value={pedido.id}>
                    {t("tableAccount.order", { number: pedido.order_number })} · {pedido.customer_name}
                  </option>)}
                </select>
              </label>}
            </>
          ))}
          <Input placeholder={t("manualOrder.customerName")} className="h-11"
            value={nome} onChange={(e) => setNome(e.target.value)} />
          <Input placeholder={t("manualOrder.customerPhone")} className="h-11" type="tel" autoComplete="tel"
            value={telefone} onChange={(e) => setTelefone(e.target.value)} />
          <p className="text-xs text-muted-foreground">{t("common.internationalContactHint")}</p>
          {modo === "entrega" && (
            <>
              <div className="space-y-1.5 pt-1">
                <Label>{t("manualOrder.bairro")}</Label>
                <Select value={bairro} onValueChange={(value) => { setBairro(value); setDestino(null); }}>
                  <SelectTrigger aria-label={t("manualOrder.bairro")} className="h-11">
                    <SelectValue placeholder={t("manualOrder.selectBairro")} />
                  </SelectTrigger>
                  <SelectContent>
                    {bairros.map((b) => (
                      <SelectItem key={b} value={b}>{b}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {semFrota && (
                  <p className="text-xs text-problem">{t("manualOrder.noFleet", { bairro })}</p>
                )}
              </div>
              <Input placeholder={t("manualOrder.address")} className="h-11"
                value={morada} onChange={(e) => setMorada(e.target.value)} />
              {!pickupConfigured ? (
                <div className="space-y-2">
                  <p className="text-sm text-problem">{t("manualOrder.pickupRequired")}</p>
                  {onConfigurePickup && <Button type="button" variant="outline" className="w-full" onClick={onConfigurePickup}>
                    {t("manualOrder.configurePickup")}
                  </Button>}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <p className="text-sm font-medium">{t("manualOrder.destinationPoint")}</p>
                  <p className="text-xs text-muted-foreground">
                    {t(destino ? "manualOrder.destinationSelected" : "manualOrder.destinationHint")}
                  </p>
                  <Suspense fallback={<div className="h-56 rounded-lg bg-muted animate-pulse" />}>
                    <DeliveryLocationMap position={destino} onSelect={setDestino} />
                  </Suspense>
                </div>
              )}
            </>
          )}
        </div>

        <div className="space-y-2 border-t pt-3">
          <p className="text-sm text-muted-foreground">{t("manualOrder.itemCount", { count: nArtigos })}</p>
          {/* O mesmo componente do acompanhamento: comida + taxa do bairro +
              total. Sem bairro escolhido ainda não há taxa, e o número a
              negrito é só a comida — não se chama "total a pagar" ao que
              ainda vai crescer. */}
          {modo === "entrega" && <DeliveryQuoteStatus pricing={pricing} />}
          <OrderTotals
            total={totalPrevisto}
            deliveryFee={taxa}
            consumptionOption={modo}
            labelTotal={modo === "entrega" && taxa == null ? t("orderTotals.food") : t("manualOrder.totalToPay")}
          />
        </div>
        <p className="text-xs text-muted-foreground -mt-2">
          {pricing.byRoad ? t("deliveryTariff.manualHint") : t("manualOrder.totalHint")}
        </p>

        <div className="space-y-2">
          {offlineOperatorId && !online && <p className="text-sm text-muted-foreground">
            {t(modo === "entrega" ? "posQueue.onlineRequired" : "posQueue.offlineHint")}
          </p>}
          <Button variant={embedded || modo === "entrega" ? "default" : "outline"}
            className="w-full h-12" disabled={criar.isPending || nArtigos === 0 || entregaIncompleta || mesaInvalida || contaIndisponivel || (!!offlineOperatorId && !online && modo === "entrega")}
            onClick={() => criar.mutate(false)}>
            {criar.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {modo === "entrega" ? t("manualOrder.createAndDispatch")
              : t(offlineOperatorId && !online ? "posQueue.save" : "restaurantPos.placeOrder")}
          </Button>
          {onCreated && modo !== "entrega" && <Button variant="outline" className="h-12 w-full"
            disabled={criar.isPending || nArtigos === 0 || mesaInvalida || contaIndisponivel || (modo === "comer_no_local" && waiting) || (!!offlineOperatorId && !online)}
            onClick={() => criar.mutate(true)}>{t("restaurantPos.placeAndPay")}</Button>}
        </div>
        <p className="text-xs text-muted-foreground">
          {t("manualOrder.commissionHint")}
        </p>
    </>
  );
  const content = (
    <div className={embedded ? "grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]" : "space-y-4"}>
      <div className="space-y-2">
        <Label>{t("manualOrder.items")}</Label>
        <div className="relative">
          <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" className="h-11 pl-9" aria-label={t("manualOrder.searchProducts")}
            placeholder={t("manualOrder.searchProducts")} value={pesquisa}
            onChange={(event) => setPesquisa(event.target.value)} />
        </div>
        {embedded && <div aria-label={t("restaurantPos.categories")} className="flex flex-wrap gap-2 py-2">
          {[{ id: "", name: t("restaurantPos.all") }, ...categories].map((entry) => (
            <Button key={entry.id} type="button" aria-pressed={category === entry.id}
              className="h-auto min-h-11 gap-2 rounded-xl px-4 py-2"
              variant={category === entry.id ? "default" : "outline"} onClick={() => setCategory(entry.id)}>
              {entry.name}
              <span aria-hidden className="rounded-full bg-current/10 px-1.5 text-xs tabular-nums">
                {entry.id ? disponiveis.filter((item) => item.category_id === entry.id).length : disponiveis.length}
              </span>
            </Button>
          ))}
        </div>}
        {isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : isError && menu.length === 0 ? (
          <Button variant="outline" onClick={() => void refetch()}>{t("common.tryAgain")}</Button>
        ) : resultados.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t(disponiveis.length ? "manualOrder.noSearchResults" : "manualOrder.noItems")}
          </p>
        ) : embedded ? groups.map((group) => (
          <section key={group.id} className="space-y-2 pb-4">
            <h2 className="font-semibold">{group.name}</h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-4">{group.items.map(renderItem)}</div>
          </section>
        )) : resultados.map(renderItem)}
        {embedded && nArtigos > 0 && <div className="sticky bottom-2 z-10 lg:hidden">
          <Button className="w-full shadow-lg" onClick={() => setDraftOpen(true)}>
            {t("restaurantPos.current")} · {t("manualOrder.itemCount", { count: nArtigos })}
          </Button>
        </div>}
      </div>
      <aside className={embedded ? "hidden max-h-[calc(100dvh-2rem)] space-y-4 overflow-y-auto rounded-xl border bg-card p-4 shadow-sm lg:sticky lg:top-4 lg:block" : "space-y-4"}>
        {draft}
      </aside>
      {embedded && <Sheet open={draftOpen} onOpenChange={setDraftOpen}>
        <SheetContent side="right" className="w-full max-w-md space-y-4 overflow-y-auto" aria-describedby={undefined}>
          <SheetTitle className="sr-only">{t("restaurantPos.current")}</SheetTitle>
          {draft}
        </SheetContent>
      </Sheet>}
    </div>
  );
  if (embedded) return content;
  return (
    <Dialog open={aberto} onOpenChange={(o) => { setAberto(o); if (!o) limpar(); }}>
      <DialogTrigger asChild>
        <Button className="w-full h-12" variant="outline">
          <ShoppingBag className="mr-2 h-4 w-4" />
          {t(previousOrder ? "manualOrder.addForCustomer" : "manualOrder.open")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader><DialogTitle>{t("manualOrder.title")}</DialogTitle></DialogHeader>
        {content}
      </DialogContent>
    </Dialog>
  );
};

function ManualItemOffer({ name, max, offer, onChange, disabled }: {
  name: string;
  max: number;
  offer?: { qty: number; reason: string };
  onChange: (offer?: { qty: number; reason: string }) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState("");
  const selectedQty = max === 1 ? 1 : qty;
  const validQty = Number.isInteger(selectedQty) && selectedQty >= 1 && selectedQty <= max;

  if (!editing) return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {offer && <span>{t("restaurantPos.freeUnits", { count: offer.qty })}</span>}
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => {
        setQty(offer?.qty ?? 1);
        setReason(offer?.reason ?? "");
        setEditing(true);
      }}>{t(offer ? "restaurantPos.editOffer" : "restaurantPos.applyOffer")}</Button>
    </div>
  );

  return (
    <form aria-label={name} className="space-y-2 rounded-lg border bg-muted/30 p-2 text-sm" onSubmit={(event) => {
      event.preventDefault();
      if (disabled || !validQty || !reason.trim()) return;
      onChange({ qty: selectedQty, reason: reason.trim() });
      setEditing(false);
    }}>
      {max > 1 && <label className="block space-y-1">
        <span>{t("restaurantPos.offerQuantity")}</span>
        <Input type="number" min={1} max={max} value={selectedQty || ""} required
          onChange={(event) => setQty(Number(event.target.value))} />
      </label>}
      <label className="block space-y-1">
        <span>{t("restaurantPos.offerReason")}</span>
        <Input required maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" disabled={disabled || !validQty || !reason.trim()}>{t("common.confirm")}</Button>
        <Button size="sm" type="button" variant="ghost" onClick={() => setEditing(false)}>{t("common.cancel")}</Button>
        {offer && <Button size="sm" type="button" variant="ghost" disabled={disabled}
          onClick={() => { onChange(); setEditing(false); }}>{t("restaurantPos.removeOffer")}</Button>}
      </div>
    </form>
  );
}
