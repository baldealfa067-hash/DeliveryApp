import { DeliveryQuoteStatus } from "@/components/DeliveryQuoteStatus";
import { deliveryQuoteExpired } from "@/hooks/useDeliveryTariff";
import { lazy, Suspense, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Minus, Plus, Search, ShoppingBag } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { OrderTotals } from "@/components/OrderTotals";
import { useBairros } from "@/hooks/useBairros";
import { useDeliveryPrice } from "@/hooks/useFleet";
import { searchKey } from "@/lib/searchKey";
import { formatCFA } from "@/lib/format";
import { useBusinessOrders, type Order } from "@/hooks/useOrders";
import { openTableAccounts } from "@/lib/restaurantTableAccounts";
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
}

const rpc = supabase.rpc.bind(supabase) as unknown as (
  fn: string, args?: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>;

export const ManualOrderDialog = ({ businessId, pickupConfigured, onConfigurePickup, previousOrder }: {
  businessId: string;
  pickupConfigured: boolean;
  onConfigurePickup?: () => void;
  previousOrder?: Pick<Order, "id" | "order_number" | "customer_name" | "customer_phone" | "table_number">;
}) => {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [pesquisa, setPesquisa] = useState("");
  const [quantidades, setQuantidades] = useState<Record<string, number>>({});
  const [ofertas, setOfertas] = useState<Record<string, number>>({});
  const [nome, setNome] = useState(previousOrder?.customer_name ?? "");
  const [telefone, setTelefone] = useState(previousOrder?.customer_phone ?? "");
  const [conta, setConta] = useState("");
  const [mesa, setMesa] = useState(previousOrder?.table_number?.toString() ?? "");
  const [modo, setModo] = useState<"comer_no_local" | "para_levar" | "entrega">("comer_no_local");
  const numeroMesa = Number(mesa);
  const mesaInvalida = modo === "comer_no_local" &&
    (!/^\d+$/.test(mesa) || numeroMesa < 1 || numeroMesa > 2147483647);
  const { data: pedidos = [] } = useBusinessOrders(aberto && !previousOrder && modo === "comer_no_local" && !mesaInvalida ? businessId : null);
  const contas = openTableAccounts(pedidos, numeroMesa);
  const contaIndisponivel = !previousOrder && modo === "comer_no_local" && !!conta && !contas.some((pedido) => pedido.id === conta);
  const [bairro, setBairro] = useState("");
  const [morada, setMorada] = useState("");
  const [destino, setDestino] = useState<GeoPosition | null>(null);

  const { data: bairros = [] } = useBairros();
  const pricing = useDeliveryPrice(aberto && modo === "entrega" ? bairro || null : null,
    { businessId, destination: pickupConfigured ? destino : null });
  const { data: precoEntrega, isLoading: aCarregarPreco } = pricing;
  const taxa = modo === "entrega" ? precoEntrega?.preco ?? null : null;
  const semFrota = modo === "entrega" && !!bairro && !aCarregarPreco && !precoEntrega && !pricing.byRoad && !pricing.tariffPending && !pricing.isError;
  const entregaIncompleta = modo === "entrega" && (!bairro || aCarregarPreco || !precoEntrega || !destino || !pickupConfigured || pricing.isError || pricing.priceChanged);

  const { data: menu = [] } = useQuery({
    queryKey: ["menu-para-manual", businessId],
    enabled: aberto,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("menu_items")
        .select("id, name, price, is_orderable, track_stock, stock_qty")
        .eq("business_id", businessId)
        .order("name");
      if (error) throw new Error(error.message);
      return (data ?? []) as ItemMenu[];
    },
  });

  const disponiveis = useMemo(() => menu.filter((m) => m.is_orderable), [menu]);
  const termo = searchKey(pesquisa);
  const resultados = disponiveis.filter((item) => searchKey(item.name).includes(termo));
  const totalPrevisto = useMemo(
    () => disponiveis.reduce((s, m) => s + m.price * ((quantidades[m.id] ?? 0) - (ofertas[m.id] ?? 0)), 0),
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
    mutationFn: async () => {
      if (contaIndisponivel) throw new Error(t("tableAccount.unavailable"));
      if (mesaInvalida) throw new Error(t("manualOrder.tableRequired"));
      const itens = Object.entries(quantidades).flatMap(([menu_item_id, qty]) => {
        const freeQty = ofertas[menu_item_id] ?? 0;
        return [
          { menu_item_id, qty: qty - freeQty, complimentary: false },
          { menu_item_id, qty: freeQty, complimentary: true },
        ].filter((item) => item.qty > 0);
      });
      if (itens.length === 0) throw new Error(t("manualOrder.pickAtLeastOne"));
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
        ...(modo === "comer_no_local" ? { p_table_number: numeroMesa } : {}),
        ...(modo === "comer_no_local" && (previousOrder || conta) ? { p_account_order_id: previousOrder?.id ?? conta } : {}),
        ...(modo === "entrega" && precoEntrega?.quoteId ? { p_delivery_quote_id: precoEntrega.quoteId } : {}),
        p_customer_lat: modo === "entrega" ? destino?.lat ?? null : null,
        p_customer_lng: modo === "entrega" ? destino?.lng ?? null : null,
      });
      if (error) throw new Error(error.message);
      return data as string;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["delivery-price"] });
      void qc.invalidateQueries({ queryKey: ["business-orders", businessId] });
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["business"] });
      toast.success(t("manualOrder.created"));
      limpar();
      setAberto(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const mudar = (id: string, delta: number) => {
    const qty = Math.max(0, (quantidades[id] ?? 0) + delta);
    setQuantidades({ ...quantidades, [id]: qty });
    if ((ofertas[id] ?? 0) > qty) setOfertas({ ...ofertas, [id]: qty });
  };

  return (
    <Dialog open={aberto} onOpenChange={(o) => { setAberto(o); if (!o) limpar(); }}>
      <DialogTrigger asChild>
        <Button className="w-full h-12" variant="outline">
          <ShoppingBag className="h-4 w-4 mr-2" />
          {t(previousOrder ? "manualOrder.addForCustomer" : "manualOrder.open")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("manualOrder.title")}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label>{t("manualOrder.items")}</Label>
            <div className="relative">
              <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" className="h-11 pl-9" aria-label={t("manualOrder.searchProducts")}
                placeholder={t("manualOrder.searchProducts")} value={pesquisa}
                onChange={(event) => setPesquisa(event.target.value)} />
            </div>
            {resultados.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t(disponiveis.length ? "manualOrder.noSearchResults" : "manualOrder.noItems")}
              </p>
            ) : (
              resultados.map((m) => (
                <div key={m.id} className="space-y-1">
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm truncate">{m.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatCFA(m.price)}
                        {m.track_stock && ` · ${t("manualOrder.inStock", { count: m.stock_qty ?? 0 })}`}
                      </p>
                    </div>
                    <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0"
                      onClick={() => mudar(m.id, -1)} disabled={!quantidades[m.id]}>
                      <Minus className="h-4 w-4" />
                    </Button>
                    <span className="w-6 text-center text-sm tabular-nums">{quantidades[m.id] ?? 0}</span>
                    <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0"
                      onClick={() => mudar(m.id, 1)}>
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>
                  {!!quantidades[m.id] && (
                    <label className="flex items-center justify-end gap-2 text-xs">
                      {t("manualOrder.freeUnits", { name: m.name })}
                      <select className="rounded border bg-background p-1" value={ofertas[m.id] ?? 0}
                        onChange={(event) => setOfertas({ ...ofertas, [m.id]: Number(event.target.value) })}>
                        {Array.from({ length: quantidades[m.id] + 1 }, (_, qty) => (
                          <option key={qty} value={qty}>{qty}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              ))
            )}
          </div>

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
            {modo === "comer_no_local" && (
              <label className="block space-y-1 text-sm">
                <span>{t("manualOrder.tableNumber")}</span>
                <Input inputMode="numeric" maxLength={10} value={mesa}
                  disabled={!!previousOrder}
                  onChange={(event) => { setMesa(event.target.value.replace(/\D/g, "")); setConta(""); }} />
              </label>
            )}
            {modo === "comer_no_local" && !mesaInvalida && (
              previousOrder ? <p className="text-sm">{t("tableAccount.addTo", { number: previousOrder.order_number })}</p> : (
                <label className="block space-y-1 text-sm">
                  <span>{t("tableAccount.label")}</span>
                  <select className="h-11 w-full rounded-lg border bg-background px-2" value={conta}
                    onChange={(event) => setConta(event.target.value)}>
                    <option value="">{t("tableAccount.new")}</option>
                    {contas.map((pedido) => <option key={pedido.id} value={pedido.id}>
                      {t("tableAccount.order", { number: pedido.order_number })} · {pedido.customer_name}
                    </option>)}
                  </select>
                  {contaIndisponivel && <p role="alert">{t("tableAccount.unavailable")}</p>}
                </label>
              )
            )}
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
            <Button variant={modo === "entrega" ? "default" : "outline"}
              className="w-full h-12" disabled={criar.isPending || nArtigos === 0 || entregaIncompleta || mesaInvalida || contaIndisponivel}
              onClick={() => criar.mutate()}>
              {criar.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {modo === "entrega" ? t("manualOrder.createAndDispatch") : t("manualOrder.createAsPreparing")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("manualOrder.commissionHint")}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
};
