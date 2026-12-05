import { CancelReadyOrder } from "@/components/CancelReadyOrder";
import { RestaurantCheckout, usesRestaurantCheckout } from "@/components/RestaurantCheckout";
import { RestaurantOrderOffers } from "@/components/RestaurantOrderOffers";
import { ManualOrderDialog } from "@/components/ManualOrderDialog";
import { supabase } from "@/integrations/supabase/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { OrderPrintActions } from "@/components/OrderPrintActions";
import { CustomerContactLinks } from "@/components/CustomerContactLinks";
import { DeliveryConfirmationCode } from "@/components/DeliveryConfirmationCode";
import { useState, useEffect } from "react";
import {
  Package,
  CheckCircle2,
  ChefHat,
  UtensilsCrossed,
  Timer,
  XCircle,
  Copy,
  Check,
  Truck,
  MapPin,
  Volume2,
  CreditCard,
  Inbox,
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
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBusinessOrders, useUpdateOrderStatus, useValidateOrderPayment, useReofferDelivery, type Order } from "@/hooks/useOrders";
import { orderStatusTone, paymentStatusTone, TONE_SOFT, TONE_STRONG } from "@/lib/orderStatus";
import { useTranslation } from "react-i18next";
import { formatCFA } from "@/lib/format";
import { OrderTotals, temTaxaDeEntrega, totalAPagar } from "@/components/OrderTotals";
import { cn } from "@/lib/utils";
import { DeliveryProofView } from "@/components/DeliveryProofView";
import { toast } from "sonner";
import { restaurantOrderActions } from "@/lib/orderTransitions";
import { BUCKET_PRIVADO } from "@/lib/armazenamentoPrivado";
import { AudioPrivado, ImagemPrivada } from "@/components/MediaPrivada";

const DELIVERY_IN_PROGRESS_STATUSES = [
  "saiu_para_entrega",
  "aguardando_motorista",
  "motorista_encontrado",
  "pedido_recolhido",
  "a_caminho",
];

const STATUS_TABS = [
  { value: "novo", label: "orderStatus.novo", icon: Package },
  { value: "confirmado", label: "orderStatus.confirmado", icon: CheckCircle2 },
  { value: "em_preparacao", label: "orderStatus.em_preparacao", icon: ChefHat },
  { value: "pronto", label: "orderStatus.pronto", icon: UtensilsCrossed },
  { value: "em_entrega", label: "orderStatus.em_entrega", icon: Truck },
  // Era `entregue`. Depois da fusao da Fase 1 esse filtro nunca encontrava
  // nada e os pedidos concluidos ficavam invisiveis ao restaurante.
  { value: "concluido", label: "orderStatus.concluido", icon: CheckCircle2 },
  { value: "cancelado", label: "orderStatus.cancelado", icon: XCircle },
];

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

const hora = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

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
  businessId: string;
  canCancel: boolean;
  initialTab?: string;
  showSourceFilter?: boolean;
}

const OrderManagement = ({ businessId, canCancel, initialTab = "novo", showSourceFilter = false }: OrderManagementProps) => {
  const { t } = useTranslation();
  const { data: allOrders = [], isLoading, refetch } = useBusinessOrders(businessId);
  const updateStatus = useUpdateOrderStatus();
  const validatePayment = useValidateOrderPayment();
  const reoffer = useReofferDelivery();
  const [origin, setOrigin] = useState("all");
  const [activeTab, setActiveTab] = useState(initialTab);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [prepTimeDialogOpen, setPrepTimeDialogOpen] = useState(false);
  const [prepTimeInput, setPrepTimeInput] = useState("");
  const [pendingStatus, setPendingStatus] = useState("");

  useEffect(() => {
    const interval = setInterval(() => refetch(), 10000);
    return () => clearInterval(interval);
  }, [refetch]);

  const getOrdersByStatus = (status: string) => allOrders.filter((order) => {
    if (origin !== "all" && (order.source === "manual" ? "manual" : "online") !== origin) return false;
    if (status === "em_entrega") return DELIVERY_IN_PROGRESS_STATUSES.includes(order.status);
    if (status === "em_preparacao") return order.status === status || order.status === "na_cozinha";
    if (status === "concluido") return order.status === status || order.status === "entregue";
    return order.status === status;
  });

  // O pedido escolhido vem sempre da lista actual, para o painel lateral não
  // ficar preso a uma cópia velha quando o estado muda por baixo (a lista
  // recarrega de 10 em 10 segundos).
  const selected = selectedOrder ? allOrders.find((o) => o.id === selectedOrder.id) ?? null : null;

  const openOrder = (order: Order) => {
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
      setPendingStatus(newStatus);
      setPrepTimeInput("");
      onSuccess?.();
      setPrepTimeDialogOpen(true);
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
        newStatus: pendingStatus,
        preparationTime: time,
      });
      setPrepTimeDialogOpen(false);
      setSelectedOrder(null);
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
    />
  );

  // A accao que faz avancar o pedido e' a principal; cancelar e' rara e fica
  // discreta ao lado de "Ver" (§5.5: uma accao principal larga, em baixo).
  const statusActions = (order: Order, onSuccess?: () => void) => {
    const { steps, requiresDriverProof } = restaurantOrderActions(order.status, order.consumption_option);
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
    return { avancar, agir, podeReoferecer, reoferecer, requiresDriverProof };
  };

  return (
    <div>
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
        {/* Colunas pela largura do ecrã, com o rótulo mais comprido ("Confirmados")
            a caber inteiro: 2 abaixo de 360px, 3 num telemóvel, 4 daí para cima.
            Sem 7 colunas em `lg`: o painel é estreito mesmo num ecrã largo, e as
            células ficavam com 87px, a partir as palavras a meio. */}
        <TabsList className="grid h-auto w-full grid-cols-2 gap-1 bg-muted/50 p-1 min-[360px]:grid-cols-3 sm:grid-cols-4">
          {STATUS_TABS.map((tab) => {
            const count = getOrdersByStatus(tab.value).length;
            const Icon = tab.icon;
            return (
              <TabsTrigger
                key={tab.value}
                value={tab.value}
                // `min-w-0` + `whitespace-normal` + `break-words`: o TabsTrigger base
                // traz `whitespace-nowrap`, e numa grelha de 3 colunas a 360px
                // "Confirmados (1)" era mais largo que a célula e escrevia por
                // cima de "Preparação (1)". Agora o rótulo quebra dentro da sua
                // célula, e o contador vai para uma linha própria — nenhum dos
                // dois consegue sair para a célula vizinha, em largura nenhuma.
                className="flex min-h-14 min-w-0 flex-col items-center gap-0.5 overflow-hidden whitespace-normal px-1 py-2 text-caption data-[state=active]:bg-background data-[state=active]:shadow-sm"
              >
                <Icon className={cn("h-4 w-4 shrink-0", TONE_STRONG[orderStatusTone(tab.value)])} aria-hidden="true" />
                <span className="w-full break-words text-center leading-tight">
                  {t(`orderManagement.tab.${tab.value}`, t(tab.label))}
                </span>
                {count > 0 && <span className="font-bold leading-none">({count})</span>}
              </TabsTrigger>
            );
          })}
        </TabsList>

        {STATUS_TABS.map((tab) => {
          const orders = getOrdersByStatus(tab.value);
          return (
            <TabsContent key={tab.value} value={tab.value}>
              {isLoading ? (
                <div className="mt-3 flex flex-col gap-3">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <OrderCardSkeleton key={i} />
                  ))}
                </div>
              ) : orders.length === 0 ? (
                <div className="flex flex-col items-center px-6 py-12 text-center">
                  <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted">
                    <Inbox className="h-7 w-7 text-muted-foreground" aria-hidden="true" />
                  </div>
                  <p className="mt-4 text-body text-muted-foreground">
                    {t(`orderManagement.empty.${tab.value}`, t("orderManagement.noOrders"))}
                  </p>
                </div>
              ) : (
                // Uma coluna. Em ecrã largo os cartões continuam compactos e
                // repartem-se por colunas, para o espaço não ficar vazio — mas
                // sem painel de detalhe fixo ao lado: o detalhe é sempre modal,
                // igual em telemóvel e em computador.
                <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {orders.map((order) => (
                    <OrderCard key={order.id} order={order} onOpen={() => openOrder(order)} />
                  ))}
                </div>
              )}
            </TabsContent>
          );
        })}
      </Tabs>

      {/* Detalhe completo em diálogo, em qualquer tamanho de ecrã. */}
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        {/* [&>*]:min-w-0 — o DialogContent do shadcn e' uma grelha, e os filhos com
            min-width:auto faziam a faixa crescer ate' ao conteudo mais largo (o
            leitor de audio), empurrando tudo para fora do ecra em telemovel. */}
        <DialogContent className="max-h-[85vh] w-[calc(100vw-2rem)] max-w-md overflow-y-auto [&>*]:min-w-0 sm:w-full sm:max-w-lg">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-title">
                  #{selected.order_number}
                  <StatusBadge status={selected.status} />
                </DialogTitle>
                <DialogDescription>{new Date(selected.created_at).toLocaleString()}</DialogDescription>
              </DialogHeader>

              {canCancel && selected.status !== "cancelado" && (
                <div>
                  <CancelReadyOrder key={selected.id} orderId={selected.id} orderNumber={selected.order_number}
                    ownerCancellation mayBePaid={selected.total > 0
                      && (selected.payment_status === "validado" || ["concluido", "entregue"].includes(selected.status))} />
                </div>
              )}
              {detailFor(selected)}
              <RestaurantOrderOffers key={`offers-${selected.id}`} order={selected} />
              {usesRestaurantCheckout(selected) && (
                <RestaurantCheckout key={selected.id} order={selected} orders={allOrders} onOpenOrder={openOrder} />
              )}
              {selected.source === "manual" && selected.consumption_option === "comer_no_local"
                && ["novo", "confirmado", "em_preparacao", "pronto"].includes(selected.status) && (
                  <div className="space-y-2">
                    <MoveOrderTable key={selected.id} order={selected} />
                    {selected.table_number && (
                      <ManualOrderDialog key={`add-${selected.id}-${selected.table_number}`}
                        businessId={businessId} pickupConfigured={false} previousOrder={selected} />
                    )}
                  </div>
                )}
              <OrderPrintActions key={JSON.stringify([selected.id, selected.items])} order={selected} hideReceipt={usesRestaurantCheckout(selected)} />

              <DialogFooter className="sm:flex-col sm:space-x-0">
                <OrderActions
                  {...statusActions(selected, () => setDetailOpen(false))}
                  pending={updateStatus.isPending}
                  reofferPending={reoffer.isPending}
                />
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Payment proof preview */}
      <Dialog open={!!proofPreviewUrl} onOpenChange={(o) => { if (!o) setProofPreviewUrl(null); }}>
        <DialogContent className="w-auto max-w-[90vw] border-0 bg-transparent p-0 shadow-none">
          {proofPreviewUrl && (
            <img src={proofPreviewUrl} alt={t("orderManagement.paymentProof")} className="mx-auto max-h-[80vh] max-w-full rounded-lg object-contain" />
          )}
        </DialogContent>
      </Dialog>

      {/* Prep Time Dialog */}
      <Dialog open={prepTimeDialogOpen} onOpenChange={setPrepTimeDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("orderManagement.prepTimeTitle")}</DialogTitle>
            <DialogDescription>{t("orderManagement.prepTimeDesc")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="prep-time">{t("orderManagement.prepTimeMinutes")}</Label>
              <Input
                id="prep-time"
                type="number"
                min="5"
                max="180"
                placeholder="30"
                value={prepTimeInput}
                onChange={(e) => setPrepTimeInput(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPrepTimeDialogOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button onClick={confirmPrepTime} disabled={updateStatus.isPending} className="gap-2">
              <Timer className="h-4 w-4" />
              {t("common.confirm")}
            </Button>
          </DialogFooter>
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
  agir,
  pending,
  podeReoferecer,
  reoferecer,
  reofferPending,
  requiresDriverProof,
}: {
  avancar?: string;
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
          {t(`orderManagement.advanceTo.${avancar}`, t(`orderStatus.${avancar}`, avancar))}
        </Button>
      )}

    </div>
  );
};

function MoveOrderTable({ order }: { order: Order }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [destination, setDestination] = useState("");
  const tableNumber = Number(destination);
  const move = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("move_manual_order_table", {
        p_order_id: order.id,
        p_table_number: tableNumber,
      });
      if (error || !data) throw new Error(t("manualOrder.moveFailed"));
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["business-orders", order.business_id] });
      setDestination("");
      toast.success(t("manualOrder.tableMoved", { number: tableNumber }));
    },
    onError: (error: Error) => toast.error(error.message),
  });

  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); move.mutate(); }}>
      <label className="flex-1 space-y-1 text-sm">
        <span>{t("manualOrder.destinationTable")}</span>
        <Input inputMode="numeric" maxLength={10} value={destination}
          onChange={(event) => setDestination(event.target.value.replace(/\D/g, ""))} />
      </label>
      <Button variant="outline" type="submit" disabled={move.isPending || tableNumber < 1
        || tableNumber > 2147483647 || tableNumber === order.table_number}>{t("manualOrder.moveTable")}</Button>
    </form>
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
const OrderCard = ({ order, onOpen }: { order: Order; onOpen: () => void }) => {
  const { t } = useTranslation();

  const consumo = t(CONSUMPTION_LABEL_KEYS[order.consumption_option] ?? "", order.consumption_option);
  const resumo =
    order.items.length === 1
      ? `${order.items[0].name} x${order.items[0].qty}`
      : t("orderManagement.itemCount", { count: order.items.length });

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full flex-col items-stretch justify-start rounded-lg border bg-card p-4 text-left shadow-soft transition-all hover:shadow-elevated active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-title">#{order.order_number}</p>
            {/* Fase 2.4 — a origem importa ao bolso do dono: um pedido manual
                não gera comissão da plataforma. Marca-se só o manual; o da
                aplicação é o caso normal e não precisa de etiqueta. */}
            {order.source === "manual" && (
              <span className="shrink-0 rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                Manual
              </span>
            )}
          </div>
          <p className="text-caption text-muted-foreground">{hora(order.created_at)}</p>
        </div>
        <div className="shrink-0">
          <OrderTotals
            variant="stacked"
            total={order.total}
            deliveryFee={order.delivery_fee}
            consumptionOption={order.consumption_option}
          />
        </div>
      </div>

      <div className="mt-2">
        <StatusBadge status={order.status} />
      </div>

      {/* Cliente e tipo de consumo: informação, não estado — sem badge próprio,
          para não competir com o único badge que indica o estado do pedido. */}
      <p className="mt-2 truncate text-body">
        {order.customer_name}
        <span className="text-muted-foreground"> · {consumo}</span>
      </p>

      {order.table_number && (
        <p className="mt-0.5 text-caption font-medium">{t("manualOrder.table", { number: order.table_number })}</p>
      )}
      <p className="mt-0.5 truncate text-caption text-muted-foreground">{resumo}</p>

      {/* Pagamento online: discreto. Ícone e texto curto, nunca só a cor (§3). */}
      {order.payment_method === "online" && (
        <p
          className={cn(
            "mt-2 flex items-center gap-1.5 text-caption",
            TONE_STRONG[paymentStatusTone(order.payment_status)]
          )}
        >
          <CreditCard className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t(`orderManagement.paymentShort_${order.payment_status}`, order.payment_status ?? "")}
        </p>
      )}
    </button>
  );
};

/** Corpo do detalhe do pedido, partilhado pelo diálogo e pelo painel lateral. */
const OrderDetail = ({
  order,
  onPreviewProof,
  onValidatePayment,
  validating,
}: {
  order: Order;
  onPreviewProof: (url: string) => void;
  onValidatePayment: (status: "validado" | "rejeitado") => void;
  validating: boolean;
}) => {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [adjustment, setAdjustment] = useState<{ index: number; items: Order["items"] } | null>(null);
  const [reason, setReason] = useState("");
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
          <div className="flex justify-between border-t pt-1.5">
            <OrderTotals
              total={order.total}
              deliveryFee={order.delivery_fee}
              consumptionOption={order.consumption_option}
              labelTotal={t("orderTracking.total")}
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

      {order.preparation_time && (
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
