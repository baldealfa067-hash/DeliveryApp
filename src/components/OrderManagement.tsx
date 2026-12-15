import { RestaurantDriverCallbacks } from "@/components/RestaurantDriverCallbacks";
import { AddOrderItemsDialog } from "@/components/AddOrderItemsDialog";
import { isFullRestaurantOffer, openRestaurantAccountMembers } from "@/lib/restaurantTableAccounts";
import { useRestaurantTables } from "@/components/RestaurantTables";
import { searchKey } from "@/lib/searchKey";
import { CancelReadyOrder } from "@/components/CancelReadyOrder";
import { RestaurantCheckout, usesRestaurantCheckout } from "@/components/RestaurantCheckout";
import { RestaurantOrderOffers, canMarkRestaurantOffers, type RestaurantOfferDraft } from "@/components/RestaurantOrderOffers";
import { ManualOrderDialog } from "@/components/ManualOrderDialog";
import { supabase } from "@/integrations/supabase/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RestaurantOrderPreparation } from "@/components/RestaurantPreparation";
import { OrderPrintActions } from "@/components/OrderPrintActions";
import { CustomerContactLinks } from "@/components/CustomerContactLinks";
import { DeliveryConfirmationCode } from "@/components/DeliveryConfirmationCode";
import { useState, useEffect, type ReactNode } from "react";
import {
  Timer,
  XCircle,
  Copy,
  Check,
  Truck,
  MapPin,
  Volume2,
  Inbox,
  Gift,
  Minus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBusinessOrders, useUpdateOrderStatus, useValidateOrderPayment, useReofferDelivery, type Order } from "@/hooks/useOrders";
import { orderStatusTone, paymentStatusTone, TONE_SOFT } from "@/lib/orderStatus";
import { useTranslation } from "react-i18next";
import { formatCFA } from "@/lib/format";
import { OrderTotals, temTaxaDeEntrega, totalAPagar } from "@/components/OrderTotals";
import { cn } from "@/lib/utils";
import { DeliveryProofView } from "@/components/DeliveryProofView";
import { toast } from "sonner";
import { restaurantOrderActions } from "@/lib/orderTransitions";
import { BUCKET_PRIVADO } from "@/lib/armazenamentoPrivado";
import { AudioPrivado, ImagemPrivada } from "@/components/MediaPrivada";

const HISTORY_STATUSES = ["concluido", "entregue", "cancelado"];

// A tabela do painel vive agora em @/lib/orderTransitions, ao lado da matriz
// que espelha o servidor, e ha um teste que garante que uma e subconjunto da
// outra. Aqui ficava uma copia solta que ainda apontava para `entregue` --
// estado fundido em `concluido` na Fase 1 -- e que por isso oferecia ao
// restaurante um botao que o servidor ja recusava.

// Chaves de tradução, não texto fixo: antes eram emoji + português no código,
// o que deixava esta parte por traduzir e o emoji saía partido em alguns
// sistemas. São as mesmas chaves que a página do restaurante já usa.
const CONSUMPTION_LABEL_KEYS: Record<string, string> = {
  comer_no_local: "businessDetail.consumption.eatIn",
  para_levar: "businessDetail.consumption.takeAway",
  entrega: "businessDetail.consumption.delivery",
};


/** Badge de estado. Cor + texto: a cor nunca vai sozinha (§3). */
const StatusBadge = ({ status, className }: { status: string; className?: string }) => {
  const { t } = useTranslation();
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-caption",
        TONE_SOFT[orderStatusTone(status)],
        className
      )}
    >
      {t(`orderStatus.${status}`, status)}
    </span>
  );
};

function OrderProgress({ order }: { order: Order }) {
  const { t } = useTranslation();
  const manual = usesRestaurantCheckout(order);
  const state = order.status === "cancelado" ? null : isFullRestaurantOffer(order) ? "complimentaryOrder"
    : order.payment_status === "validado" ? "paid"
    : order.payment_status === "pendente" && !HISTORY_STATUSES.includes(order.status) ? "unpaid" : null;
  return <span className="inline-flex flex-wrap items-center gap-1">
    {(!manual || !state) && <StatusBadge status={order.status} />}
    {state && <span className="rounded-full bg-muted px-2.5 py-1 text-sm">{t(`restaurantPos.${state}`)}</span>}
  </span>;
}

const PaymentBadge = ({ status }: { status: string | null | undefined }) => {
  const { t } = useTranslation();
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-caption",
        TONE_SOFT[paymentStatusTone(status)]
      )}
    >
      {t(`orderManagement.paymentStatus_${status}`, status ?? "")}
    </span>
  );
};

interface CopyButtonProps {
  text: string;
  label: string;
}

const CopyButton = ({ text, label }: CopyButtonProps) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const textArea = document.createElement("textarea");
      textArea.value = text;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand("copy");
      document.body.removeChild(textArea);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={handleCopy}
      className="h-9 shrink-0 gap-1 px-2 text-caption"
    >
      {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
      {label}
    </Button>
  );
};

/** Leitor da indicação de morada gravada pelo cliente. */
const VoiceNote = ({ url, customerName }: { url: string; customerName: string | null }) => {
  const { t } = useTranslation();
  return (
    <div className="rounded-md bg-pending-soft px-3 py-2">
      <p className="mb-1 flex items-center gap-1.5 text-caption text-pending-foreground">
        <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        {t("orderManagement.voiceDirectionFrom", { name: customerName ?? t("orderManagement.voiceDirection") })}
      </p>
      <AudioPrivado bucket={BUCKET_PRIVADO.notasVoz} refFicheiro={url} className="w-full min-w-0" />
    </div>
  );
};

interface OrderManagementProps {
  userId?: string;
  businessId: string;
  canCancel: boolean;
  newOrder?: { id: string; payNow: boolean } | null;
  onNewOrderOpened?: () => void;
  onCreditRecorded?: () => void;
  showSourceFilter?: boolean;
  showPreparation?: boolean;
  historyAction?: ReactNode;
}

const OrderManagement = ({ businessId, userId, canCancel, newOrder, onNewOrderOpened, onCreditRecorded, showSourceFilter = false, showPreparation = false, historyAction }: OrderManagementProps) => {
  const { t } = useTranslation();
  const { data: allOrders = [], isLoading } = useBusinessOrders(businessId);
  const updateStatus = useUpdateOrderStatus();
  const validatePayment = useValidateOrderPayment();
  const reoffer = useReofferDelivery();
  const [wide, setWide] = useState(false);
  const [search, setSearch] = useState("");
  useEffect(() => {
    const query = window.matchMedia?.("(min-width: 1280px)");
    if (!query) return;
    const sync = () => setWide(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  const [origin, setOrigin] = useState("all");
  const [activeTab, setActiveTab] = useState("active");
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [offerDraft, setOfferDraft] = useState<RestaurantOfferDraft | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [editingPrepTime, setEditingPrepTime] = useState(false);
  const [prepTimeInput, setPrepTimeInput] = useState("");


  const ordersFor = (view: string) => allOrders.filter((order) =>
    (origin === "all" || (order.source === "manual" ? "manual" : "online") === origin)
    && (view === "history") === (HISTORY_STATUSES.includes(order.status) || isFullRestaurantOffer(order))
    && searchKey(`#${order.order_number} ${order.customer_name ?? ""} ${order.table_number ? t("manualOrder.table", { number: order.table_number }) : ""}`)
      .includes(searchKey(search)),
  );

  const [focusPayment, setFocusPayment] = useState(false);
  useEffect(() => {
    if (!newOrder) return;
    const created = allOrders.find((order) => order.id === newOrder.id);
    if (!created) return;
    if (isFullRestaurantOffer(created)) {
      onNewOrderOpened?.();
      return;
    }
    setSelectedOrder(created);
    setDetailOpen(true);
    setActiveTab("active");
    setFocusPayment(newOrder.payNow);
    onNewOrderOpened?.();
  }, [allOrders, newOrder, onNewOrderOpened]);

  // O pedido escolhido vem sempre da lista actual, para o painel lateral não
  // ficar preso a uma cópia velha quando o estado muda por baixo (a lista
  // recarrega de 10 em 10 segundos).
  const selected = selectedOrder ? allOrders.find((o) => o.id === selectedOrder.id) ?? null : null;

  const openOrder = (order: Order) => {
    setFocusPayment(false);
    setEditingPrepTime(false);
    setSelectedOrder(order);
    setDetailOpen(true);
  };

  const reportStatusError = (error: unknown) => {
    const message = (error as { message?: string } | null)?.message;
    toast.error(message || t("orderManagement.statusUpdateFailed"));
  };

  const handleStatusChange = async (orderId: string, newStatus: string, onSuccess?: () => void) => {
    if (newStatus === "em_preparacao") {
      setSelectedOrder(allOrders.find((o) => o.id === orderId) ?? null);
      setPrepTimeInput("");
      onSuccess?.();
      setEditingPrepTime(true);
      return;
    }
    try {
      await updateStatus.mutateAsync({ orderId, newStatus });
      onSuccess?.();
    } catch (err) {
      reportStatusError(err);
    }
  };

  const confirmPrepTime = async () => {
    if (!selectedOrder) return;
    const time = parseInt(prepTimeInput) || 30;
    try {
      await updateStatus.mutateAsync({
        orderId: selectedOrder.id,
        newStatus: "em_preparacao",
        preparationTime: time,
      });
      setEditingPrepTime(false);
    } catch (err) {
      reportStatusError(err);
    }
  };

  const detailFor = (order: Order) => (
    <OrderDetail
      key={order.id}
      order={order}
      onPreviewProof={setProofPreviewUrl}
      onValidatePayment={(status) => validatePayment.mutate({ orderId: order.id, status })}
      validating={validatePayment.isPending}
      onOffer={(itemIndex, trigger) => setOfferDraft({ order, itemIndex, trigger })}
    />
  );

  // A accao que faz avancar o pedido e' a principal; cancelar e' rara e fica
  // discreta ao lado de "Ver" (§5.5: uma accao principal larga, em baixo).
  const statusActions = (order: Order, onSuccess?: () => void) => {
    const { steps, requiresDriverProof } = restaurantOrderActions(order.status, order.consumption_option, order.source);
    const avancar = steps.find((s) => s !== "cancelado" && (s !== "concluido" || !usesRestaurantCheckout(order)));
    const agir = (newStatus: string) => {
      void handleStatusChange(order.id, newStatus, onSuccess);
    };
    // Só faz sentido insistir enquanto o pedido está à espera de alguém que o
    // aceite. Assim que há motorista o estado avança e o botão desaparece
    // sozinho — quem decide de verdade é o servidor, que recusa se já tiver
    // dono (§73).
    const podeReoferecer = order.status === "aguardando_motorista";
    // Com retorno visivel nos dois sentidos: sem isto, uma recusa do servidor
    // (entrega ja aceite, bairro sem frota) nao dava sinal nenhum e o botao
    // parecia nao fazer nada.
    const reoferecer = () =>
      reoffer.mutate(order.id, {
        onSuccess: () =>
          toast.success(
            t("orderManagement.reofferQueued")
          ),
        onError: (e: unknown) =>
          toast.error(
            (e as { message?: string })?.message ??
              t("common.error", "Nao foi possivel voltar a oferecer")
          ),
      });
    return { avancar, agir, podeReoferecer, reoferecer, requiresDriverProof,
      advanceLabel: order.source === "manual" && avancar === "pronto" ? t("cashierQueue.dispatchManual") : undefined };
  };

  const closeDetails = () => {
    setDetailOpen(false);
    setEditingPrepTime(false);
  };
  const statusControls = selected && !usesRestaurantCheckout(selected) && (
    <div className="w-full space-y-2">
      {editingPrepTime ? <form className="w-full space-y-2" onSubmit={(event) => { event.preventDefault(); void confirmPrepTime(); }}>
        <Label htmlFor="prep-time">{t("orderManagement.prepTimeMinutes")}</Label>
        <Input id="prep-time" type="number" min="5" max="180" placeholder="30"
          value={prepTimeInput} onChange={(event) => setPrepTimeInput(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => setEditingPrepTime(false)}>{t("common.cancel")}</Button>
          <Button type="submit" disabled={updateStatus.isPending}><Timer className="mr-2 h-4 w-4" />{t("common.confirm")}</Button>
        </div>
      </form> : <OrderActions
        {...statusActions(selected)}
        pending={updateStatus.isPending}
        reofferPending={reoffer.isPending}
      />}
    </div>
  );
  const orderDetails = selected && (
    <>
      {wide ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{`#${selected.order_number}`}</h2>
          <Button type="button" variant="ghost" size="sm" onClick={closeDetails}>{t("common.close")}</Button>
          <OrderProgress order={selected} />
          <p className="text-sm text-muted-foreground">{new Date(selected.created_at).toLocaleString()}</p>
        </div>
      ) : (
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-title">{`#${selected.order_number}`}<OrderProgress order={selected} /></DialogTitle>
          <DialogDescription>{new Date(selected.created_at).toLocaleString()}</DialogDescription>
        </DialogHeader>
      )}

      {selected.source !== "manual" && statusControls}
      {detailOpen && selected.source === "app" && selected.consumption_option === "entrega" &&
        ["pronto", "aguardando_motorista"].includes(selected.status) &&
        <RestaurantDriverCallbacks key={selected.id} orderId={selected.id} />}
      {selected.source === "manual" && selected.consumption_option === "comer_no_local" &&
        !selected.table_number && selected.payment_status === "pendente" &&
        <p className="text-sm font-medium text-primary">{t("restaurantTables.waiting")}</p>}
      <section key={`details-${selected.id}`} className="min-w-0 space-y-2 rounded-lg border p-3">
        {detailFor(selected)}
        <AddOrderItemsDialog key={selected.id} order={selected} staff />
        {showPreparation && detailOpen &&
          <RestaurantOrderPreparation businessId={businessId} orderId={selected.id} />}
        <div className="flex flex-wrap items-start gap-2">
          {canCancel && !HISTORY_STATUSES.includes(selected.status) && (
            <CancelReadyOrder orderId={selected.id} orderNumber={selected.order_number} ownerCancellation
              mayBePaid={selected.total > 0 && (selected.payment_status === "validado" || ["concluido", "entregue"].includes(selected.status))} />
          )}
          {canMarkRestaurantOffers(selected) && <>
            <Button type="button" variant="outline" size="sm" className="gap-2"
              onClick={(event) => setOfferDraft({ order: selected, trigger: event.currentTarget })}>
              <Gift className="h-4 w-4" aria-hidden="true" />{t("restaurantGroup.selectOffers")}
            </Button>
            <Button type="button" variant="ghost" size="sm"
              onClick={(event) => setOfferDraft({ order: selected, wholeOrder: true, trigger: event.currentTarget })}>
              {t("restaurantGroup.wholeOrder")}
            </Button>
          </>}
        </div>
        {selected.source === "manual" && selected.consumption_option === "comer_no_local" &&
          selected.payment_status === "pendente" && ["novo", "confirmado", "em_preparacao", "na_cozinha", "pronto"].includes(selected.status) && (
            selected.table_number ? (
              <details className="rounded-md border px-2 py-1">
                <summary className="cursor-pointer p-1 text-sm font-medium">{t("restaurantPos.moveBill")}</summary>
                <MoveOrderTable order={selected} />
              </details>
            ) : (
              <section className="rounded-md border px-2 py-2">
                <MoveOrderTable order={selected} />
              </section>
            )
          )}
        <details className="rounded-md border px-2 py-1">
          <summary className="cursor-pointer p-1 text-sm font-medium">{t("orderPrint.title")}</summary>
          <OrderPrintActions key={JSON.stringify(selected.items)} order={selected} hideReceipt={usesRestaurantCheckout(selected)} />
        </details>
      </section>
      {usesRestaurantCheckout(selected) && !isFullRestaurantOffer(selected) && (
        <RestaurantCheckout key={`checkout-${selected.id}`} order={selected} orders={allOrders} userId={userId} onOpenOrder={openOrder} focusPayment={focusPayment}
          onCreditRecorded={() => { closeDetails(); onCreditRecorded?.(); }} />
      )}
      {selected.source === "manual" && selected.consumption_option === "comer_no_local"
        && ["novo", "confirmado", "em_preparacao", "na_cozinha", "pronto"].includes(selected.status)
        && selected.payment_status === "pendente" && (
          <div className="space-y-2">
            {selected.table_number && (
              <ManualOrderDialog key={`add-${selected.id}-${selected.table_number}`}
                businessId={businessId} pickupConfigured={false} previousOrder={selected} />
            )}
          </div>
        )}

      {selected.source === "manual" && statusControls}

    </>
  );

  return (
    <div translate="no" className="notranslate">
      <div className={cn("grid items-start gap-4", wide && detailOpen && selected && "grid-cols-[minmax(0,1fr)_minmax(360px,0.8fr)]")}>
        <div className="min-w-0">
          <Input className="mb-3 h-12 text-base" type="search" aria-label={t("restaurantTables.search")}
            placeholder={t("restaurantTables.search")} value={search} onChange={(event) => setSearch(event.target.value)} />
          {showSourceFilter && <div className="mb-3 flex flex-wrap gap-2">
            {["all", "online", "manual"].map((value) => (
              <Button key={value} aria-pressed={origin === value} variant={origin === value ? "default" : "outline"}
                onClick={() => setOrigin(value)}>{t(`restaurantPos.${value}`)}</Button>
            ))}
          </div>}
          <Tabs
            value={activeTab}
            onValueChange={(v) => {
              setActiveTab(v);
              setSelectedOrder(null);
            }}
          >
            <TabsList className="grid h-auto min-h-12 w-full grid-cols-2">
              {["active", "history"].map((view) => (
                <TabsTrigger key={view} className="min-h-10 px-1 text-sm sm:text-base" value={view}>{t(`restaurantPos.${view}`)} · {ordersFor(view).length}</TabsTrigger>
              ))}
            </TabsList>
            {["active", "history"].map((view) => {
              const groups = new Map<string, Order[]>();
              for (const order of ordersFor(view)) {
                const group = order.consumption_option === "comer_no_local" && order.table_number
                  ? t("manualOrder.table", { number: order.table_number })
                  : order.source === "manual" && order.consumption_option === "comer_no_local" && view === "active"
                    ? t("restaurantTables.waiting") : t(`restaurantPos.${order.source === "manual" ? "manual" : "online"}`);
                const members = groups.get(group);
                if (members) members.push(order);
                else groups.set(group, [order]);
              }
              return (
                <TabsContent key={view} value={view}>
                  {view === "history" && historyAction && <div className="flex justify-end py-2">{historyAction}</div>}
                  {isLoading ? (
                    <div className="mt-3 flex flex-col gap-3">
                      {Array.from({ length: 3 }).map((_, i) => (
                        <OrderCardSkeleton key={i} />
                      ))}
                    </div>
                  ) : groups.size === 0 ? (
                    <div className="flex flex-col items-center px-6 py-12 text-center">
                      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted">
                        <Inbox className="h-7 w-7 text-muted-foreground" aria-hidden="true" />
                      </div>
                      <p className="mt-4 text-body text-muted-foreground">
                        {t("orderManagement.noOrders")}
                      </p>
                    </div>
                  ) : (
                    <div className="mt-3 space-y-4">
                      {[...groups].map(([label, orders]) => (
                        <section key={label} className="space-y-2">
                          <h2 className="text-lg font-semibold">{label}</h2>
                          <div className={cn("grid grid-cols-1 gap-3", !(wide && detailOpen && selected) && orders.length > 1 && "lg:grid-cols-[repeat(auto-fit,minmax(19rem,1fr))]")}>
                            {[...new Map(orders.map((order) => [
                              view === "active" && order.table_number && order.restaurant_group_id &&
                                usesRestaurantCheckout(order) && order.payment_status === "pendente"
                                ? `${order.table_number}:${order.restaurant_group_id}` : order.id,
                              order,
                            ])).values()].map((order) => {
                              const members = view === "active" && order.table_number
                                ? openRestaurantAccountMembers(order, allOrders) : [];
                              return <OrderCard key={order.id} order={order} members={members}
                                visibleOrders={orders}
                                selectedId={detailOpen ? selected?.id : undefined}
                                onOpen={openOrder} />;
                            })}
                          </div>
                        </section>
                      ))}
                    </div>
                  )}
                </TabsContent>
              );
            })}
          </Tabs>

        </div>
        {wide ? (detailOpen && selected && (
          <aside className="sticky top-4 max-h-[calc(100dvh-2rem)] min-w-0 space-y-4 overflow-y-auto rounded-xl border bg-card p-4">
            {orderDetails}
          </aside>
        )) : <Dialog open={detailOpen && !!selected} onOpenChange={(open) => { if (!open) closeDetails(); }}>
          <DialogContent translate="no" className="notranslate max-h-[90dvh] w-[calc(100vw-1rem)] max-w-lg overflow-y-auto [&>*]:min-w-0">
            {orderDetails}
          </DialogContent>
        </Dialog>}
      </div>

      <RestaurantOrderOffers draft={offerDraft}
        onClose={(opened) => setOfferDraft((current) => current === opened ? null : current)} />

      {/* Payment proof preview */}
      <Dialog open={!!proofPreviewUrl} onOpenChange={(o) => { if (!o) setProofPreviewUrl(null); }}>
        <DialogContent className="w-auto max-w-[90vw] border-0 bg-transparent p-0 shadow-none">
          {proofPreviewUrl && (
            <img src={proofPreviewUrl} alt={t("orderManagement.paymentProof")} className="mx-auto max-h-[80vh] max-w-full rounded-lg object-contain" />
          )}
        </DialogContent>
      </Dialog>


    </div>
  );
};

/**
 * Accoes de um pedido. A que o faz avancar e' a principal — larga, em baixo.
 * Cancelar e' raro: fica discreto, sem competir com ela (§5.5).
 */
const OrderActions = ({
  avancar,
  advanceLabel,
  agir,
  pending,
  podeReoferecer,
  reoferecer,
  reofferPending,
  requiresDriverProof,
}: {
  avancar?: string;
  advanceLabel?: string;
  agir: (status: string) => void;
  pending: boolean;
  podeReoferecer?: boolean;
  reoferecer?: () => void;
  reofferPending?: boolean;
  requiresDriverProof: boolean;
}) => {
  const { t } = useTranslation();

  return (
    <div className="w-full space-y-2">
      {requiresDriverProof && <p className="text-sm text-muted-foreground">{t("orderManagement.driverProofRequired")}</p>}
      {podeReoferecer && reoferecer && (
        <Button
          variant="outline"
          onClick={reoferecer}
          disabled={reofferPending}
          className="h-12 w-full gap-2 text-body"
        >
          <Truck className="h-4 w-4" />
          {t("orderManagement.reoffer", "Voltar a chamar motorista")}
        </Button>
      )}
      {avancar && (
        <Button
          onClick={() => agir(avancar)}
          disabled={pending}
          className="h-14 w-full text-body font-semibold"
        >
          {advanceLabel ?? t(`orderManagement.advanceTo.${avancar}`, t(`orderStatus.${avancar}`, avancar))}
        </Button>
      )}

    </div>
  );
};

export function MoveOrderTable({ order }: { order: Order }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [destination, setDestination] = useState("");
  const tableNumber = Number(destination);
  const tables = useRestaurantTables(order.business_id);
  const available = tables.data?.some((entry) => Number(entry.table_number) === tableNumber && !entry.occupied);
  const move = useMutation({
    // A table move is not an offline order: surface a failed save rather than
    // leaving a selection looking saved or replaying it later unexpectedly.
    networkMode: "always",
    retry: false,
    mutationFn: async (number: number) => {
      const { data, error } = await supabase.rpc("move_manual_order_table", {
        p_order_id: order.id,
        p_table_number: number,
      });
      if (error || data !== true) throw new Error(error?.message ?? t("manualOrder.moveFailed"));
    },
    onSuccess: async (_, number) => {
      await Promise.all(["business-orders", "restaurant-tables", "restaurant-cashier-queue"].map((key) =>
        qc.invalidateQueries({ queryKey: [key, order.business_id] })));
      setDestination("");
      toast.success(t("manualOrder.tableMoved", { number }));
    },
    onError: () => {
      void qc.invalidateQueries({ queryKey: ["restaurant-tables", order.business_id] });
      void qc.invalidateQueries({ queryKey: ["business-orders", order.business_id] });
    },
  });
  const canSave = !!available && !!destination && !tables.isError && !move.isPending
    && tableNumber !== order.table_number;

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex-1 space-y-1 text-sm">
          <span>{t("manualOrder.destinationTable")}</span>
          <select className="block h-10 w-full rounded-md border bg-background px-2"
            value={destination} disabled={move.isPending}
            onChange={(event) => { move.reset(); setDestination(event.target.value); }}>
            <option value="">{t("restaurantTables.choose")}</option>
            {tables.data?.map((entry) => <option key={entry.table_number} value={entry.table_number}
              disabled={entry.occupied || Number(entry.table_number) === order.table_number}>
              {t("manualOrder.table", { number: entry.table_number })} · {t(entry.occupied ? "restaurantTables.occupied" : "restaurantTables.free")}
            </option>)}
          </select>
        </label>
        <Button variant="outline" type="button" disabled={!canSave} onClick={() => move.mutate(tableNumber)}>
          {move.isPending ? t("common.loading") : t("manualOrder.saveTable")}
        </Button>
      </div>
      {tables.isError ? <Button type="button" variant="ghost" size="sm" onClick={() => void tables.refetch()}>
        {t("common.tryAgain")}
      </Button> : move.isError ? <p role="alert" className="text-sm text-destructive">{move.error.message}</p>
        : move.isPending ? <p role="status" className="text-sm">{t("common.loading")}</p>
        : destination ? <p className="text-sm text-muted-foreground">{t("manualOrder.tableNotSaved")}</p> : null}
    </div>
  );
}

const OrderCardSkeleton = () => (
  <Card>
    <CardContent className="space-y-3 p-4">
      <div className="flex items-center justify-between">
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-6 w-20" />
      </div>
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-12 w-full" />
    </CardContent>
  </Card>
);

/**
 * Cartão da lista. Só o que serve para decidir se vale a pena abrir — sem
 * botões de acção: essas vivem todas dentro do modal de detalhe.
 */
const OrderCard = ({ order, members, visibleOrders, selectedId, onOpen }: {
  order: Order; members: Order[]; visibleOrders: Order[]; selectedId?: string; onOpen: (selected: Order) => void;
}) => {
  const { t } = useTranslation();
  const account = members.length > 0 && !!order.table_number;
  const total = account ? members.reduce((sum, member) => sum + member.total, 0) : order.total;
  if (account) {
    return <article className="space-y-2 rounded-lg border bg-card px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-lg font-semibold">{t("manualOrder.table", { number: order.table_number })}</p>
        <OrderTotals variant="stacked" total={total} consumptionOption={order.consumption_option} />
      </div>
      <div className="divide-y">
        {members.filter((member) => visibleOrders.some(({ id }) => id === member.id)).map((member) => <button key={member.id} type="button" aria-pressed={member.id === selectedId}
          className="flex min-h-12 w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded px-1 py-2 text-left text-base hover:bg-muted aria-pressed:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => onOpen(member)}>
          <span className="font-medium">#{member.order_number}</span>
          <OrderProgress order={member} />
          <span className="font-semibold tabular-nums">{formatCFA(member.total)}</span>
        </button>)}
      </div>
    </article>;
  }
  return (
    <button type="button" onClick={() => onOpen(order)} aria-pressed={selectedId === order.id}
      className="aria-pressed:border-primary flex w-full flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="min-w-0">
        <p className="text-lg font-semibold">#{order.order_number}</p>
        <p className="truncate text-sm text-muted-foreground">
          {t(CONSUMPTION_LABEL_KEYS[order.consumption_option] ?? "", order.consumption_option)}
        </p>
      </div>
      <OrderProgress order={order} />
      {order.payment_method === "online" && <PaymentBadge status={order.payment_status} />}
      <OrderTotals variant="stacked" total={total} deliveryFee={order.delivery_fee} consumptionOption={order.consumption_option} />
    </button>
  );
};

/** Corpo do detalhe do pedido, partilhado pelo diálogo e pelo painel lateral. */
const OrderDetail = ({
  order,
  onPreviewProof,
  onValidatePayment,
  validating,
  onOffer,
}: {
  order: Order;
  onPreviewProof: (url: string) => void;
  onValidatePayment: (status: "validado" | "rejeitado") => void;
  validating: boolean;
  onOffer: (index: number, trigger: HTMLButtonElement) => void;
}) => {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [adjustment, setAdjustment] = useState<{ index: number; items: Order["items"] } | null>(null);
  const [reason, setReason] = useState("");
  const canOffer = canMarkRestaurantOffers(order);
  const canReduce = usesRestaurantCheckout(order)
    && ["novo", "confirmado", "em_preparacao", "na_cozinha", "pronto"].includes(order.status)
    && order.payment_status === "pendente" && !order.payment_proof_url && order.payment_method !== "online";
  const reduce = useMutation({
    mutationFn: async ({ index, items }: NonNullable<typeof adjustment>) => {
      const { error } = await supabase.rpc("reduce_manual_order_item", {
        p_order_id: order.id, p_expected_items: items, p_item_index: index, p_reason: reason.trim(),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["business-orders", order.business_id] }),
        qc.invalidateQueries({ queryKey: ["menu-para-manual", order.business_id] }),
      ]);
      setAdjustment(null);
      setReason("");
      toast.success(t("orderReduction.saved"));
    },
    onError: (error) => {
      void qc.invalidateQueries({ queryKey: ["business-orders", order.business_id] });
      toast.error(error.message);
    },
  });

  return (
    <div className="space-y-3">
      <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-1 text-caption">
        {t(CONSUMPTION_LABEL_KEYS[order.consumption_option] ?? "", order.consumption_option)}
      </span>

      <div>
        <p className="text-caption text-muted-foreground">{t("orderManagement.customer")}</p>
        <p className="text-body font-medium">{order.customer_name}</p>
        {order.table_number && <p className="text-sm">{t("manualOrder.table", { number: order.table_number })}</p>}
        {order.customer_phone && (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <CustomerContactLinks phone={order.customer_phone} />
            <CopyButton text={order.customer_phone} label={t("common.copy")} />
          </div>
        )}
      </div>

      {order.consumption_option === "entrega" && (
        <div className="space-y-2 rounded-lg bg-progress-soft p-3">
          <p className="flex items-center gap-1.5 text-caption font-semibold text-progress-foreground">
            <Truck className="h-4 w-4" aria-hidden="true" /> {t("orderManagement.deliveryInfo")}
          </p>
          {order.bairro && (
            <div className="flex min-w-0 items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <MapPin className="h-4 w-4 shrink-0 text-progress-foreground" aria-hidden="true" />
                <span className="truncate text-body font-semibold">{order.bairro}</span>
              </div>
              <CopyButton text={order.bairro} label={t("common.copy")} />
            </div>
          )}
          {order.address && (
            <div className="flex min-w-0 items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-2">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-progress-foreground" aria-hidden="true" />
                <span className="break-words text-caption text-muted-foreground">{order.address}</span>
              </div>
              <CopyButton text={order.address} label={t("common.copy")} />
            </div>
          )}
          {order.voice_note_url && (
            <VoiceNote url={order.voice_note_url} customerName={order.customer_name} />
          )}
          {/* Fase 9.3 -- o restaurante ve a prova da entrega (§37): e ele que fica
              com a divida de comida a receber, e precisa de saber que o pedido
              chegou mesmo ao cliente. */}
          {order.consumption_option === "entrega" && !order.customer_id
            && ["motorista_encontrado", "pedido_recolhido", "a_caminho"].includes(order.status) && (
              <DeliveryConfirmationCode orderId={order.id} manual />
            )}
          {order.consumption_option === "entrega" && order.status === "concluido" && (
            <DeliveryProofView orderId={order.id} />
          )}
          <Button
            variant="outline"
            className="h-11 w-full gap-1.5 bg-card text-caption"
            onClick={() => {
              const info = [order.customer_name, order.customer_phone, order.bairro, order.address]
                .filter(Boolean)
                .join("\n");
              navigator.clipboard.writeText(info);
            }}
          >
            <Copy className="h-4 w-4" />
            {t("orderManagement.copyAllDelivery")}
          </Button>
        </div>
      )}

      <div>
        <p className="text-caption text-muted-foreground">{t("orderTracking.orderDetails")}</p>
        <div className="mt-1 space-y-1">
          {order.items.map((item, idx) => (
            <div key={idx} className="space-y-2">
              <div className="flex items-center justify-between gap-3 text-body">
                <span className="min-w-0 flex-1">{item.name} x{item.qty}{item.complimentary ? ` · ${t("orderPrint.complimentary")}` : ""}</span>
                <span className="shrink-0 font-medium">{formatCFA(item.price * item.qty)}</span>
                {canOffer && !item.complimentary && <Button type="button" variant="ghost" size="icon" className="shrink-0"
                  aria-label={t("restaurantGroup.offerItem", { name: item.name })} title={t("restaurantGroup.markOffer")}
                  onClick={(event) => onOffer(idx, event.currentTarget)}>
                  <Gift className="h-4 w-4" aria-hidden="true" />
                </Button>}
                {canReduce && (item.qty > 1 || order.items.length > 1) && (
                  <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0"
                    aria-label={t("orderReduction.decrease", { name: item.name })}
                    disabled={reduce.isPending}
                    onClick={() => { setAdjustment({ index: idx, items: order.items }); setReason(""); }}>
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </Button>
                )}
              </div>
              {canReduce && adjustment?.index === idx && (
                <div className="space-y-2 rounded-lg border p-3 text-sm">
                  <p className="font-medium">{t("orderReduction.quantity", {
                    name: adjustment.items[idx].name, from: adjustment.items[idx].qty, to: adjustment.items[idx].qty - 1,
                  })}</p>
                  <label className="block space-y-1">
                    <span>{t("orderReduction.reason")}</span>
                    <Input value={reason} maxLength={300} disabled={reduce.isPending}
                      onChange={(event) => setReason(event.target.value)} />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" disabled={!reason.trim() || reduce.isPending}
                      onClick={() => reduce.mutate(adjustment)}>{t("orderReduction.save")}</Button>
                    <Button type="button" size="sm" variant="ghost" disabled={reduce.isPending}
                      onClick={() => setAdjustment(null)}>{t("common.cancel")}</Button>
                  </div>
                </div>
              )}
            </div>
          ))}
          <div className="border-t pt-1.5">
            <OrderTotals
              total={order.total}
              deliveryFee={order.delivery_fee}
              consumptionOption={order.consumption_option}
              labelTotal={t("restaurantCompact.orderTotal")}
            />
          </div>
        </div>
      </div>

      {order.notes && (
        <div className="rounded-lg bg-muted p-3">
          <p className="text-caption text-muted-foreground">{t("orderTracking.notes")}</p>
          <p className="mt-0.5 text-body">{order.notes}</p>
        </div>
      )}

      {order.consumption_option !== "entrega" && order.address && (
        <div>
          <p className="text-caption text-muted-foreground">{t("orderTracking.deliveryAddress")}</p>
          <p className="text-body">{order.address}</p>
        </div>
      )}

      {!usesRestaurantCheckout(order) && !!order.preparation_time && (
        <div>
          <p className="text-caption text-muted-foreground">{t("orderManagement.prepTime")}</p>
          <p className="text-body">{order.preparation_time} min</p>
        </div>
      )}

      {/* Dinheiro na entrega: §28 e a decisao de 2026-09-10. Quem recebe do
          cliente e' o MOTORISTA, e e' ele que devolve o valor da comida ao
          restaurante -- nao o contrario. Sem isto escrito, o restaurante nao
          sabe o que esperar de quem.

          Nao se afirma "Pago": em dinheiro o sistema so' sabe que a entrega foi
          concluida, nao que o dinheiro mudou de maos (§84). A reconciliacao e'
          o ledger da Fase 6. */}
      {order.payment_method !== "online" && order.consumption_option === "entrega" && (
        <div className="space-y-1 rounded-lg bg-muted p-3">
          <p className="text-caption font-semibold">Dinheiro na entrega</p>
          {temTaxaDeEntrega(order.consumption_option, order.delivery_fee) ? (
            <p className="text-caption text-muted-foreground">
              O motorista recebe{" "}
              <span className="font-medium text-foreground">
                {formatCFA(totalAPagar(order.total, order.consumption_option, order.delivery_fee))}
              </span>{" "}
              do cliente e entrega-te{" "}
              <span className="font-medium text-foreground">{formatCFA(order.total)}</span>{" "}
              — o valor da comida. A taxa de entrega fica para ele.
            </p>
          ) : (
            <p className="text-caption text-muted-foreground">
              O motorista recebe{" "}
              <span className="font-medium text-foreground">{formatCFA(order.total)}</span>{" "}
              do cliente e entrega-te esse valor.
            </p>
          )}
        </div>
      )}

      {order.payment_method === "online" && (
        <div className="space-y-2 rounded-lg bg-muted p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-caption font-semibold">{t("orderManagement.onlinePayment")}</p>
            <PaymentBadge status={order.payment_status} />
          </div>
          {order.payment_proof_url && (
            <ImagemPrivada
              bucket={BUCKET_PRIVADO.comprovativos}
              refFicheiro={order.payment_proof_url}
              alt={t("orderManagement.paymentProof")}
              className="max-h-48 w-full cursor-pointer rounded-md border object-contain transition-opacity hover:opacity-90"
              onAbrir={onPreviewProof}
            />
          )}
          {order.payment_status === "pendente" && (
            // Empilhados em ecrã estreito: os rótulos são longos e os botões têm
            // whitespace-nowrap, por isso lado a lado não encolhiam e saíam fora.
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                className="h-12 flex-1 gap-1.5 text-caption"
                onClick={() => onValidatePayment("validado")}
                disabled={validating}
              >
                <Check className="h-4 w-4" />
                {t("orderManagement.confirmPayment")}
              </Button>
              <Button
                variant="destructive"
                className="h-12 flex-1 gap-1.5 text-caption"
                onClick={() => onValidatePayment("rejeitado")}
                disabled={validating}
              >
                <XCircle className="h-4 w-4" />
                {t("orderManagement.rejectPayment")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default OrderManagement;
