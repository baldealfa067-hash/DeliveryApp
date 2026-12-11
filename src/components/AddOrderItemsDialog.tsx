import { getMenuPrice } from "@/lib/menuPromotions";
import { useState, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Minus, Search, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogHeader,
  DialogTitle, DialogTrigger
} from "@/components/ui/dialog";
import type { Order } from "@/hooks/useOrders";

interface MenuItem {
  id: string;
  name: string;
  price: number;
  photo_url: string | null;
  is_orderable: boolean;
  track_stock: boolean;
  stock_qty: number | null;
  promotion_enabled: boolean;
  promotion_percent: number | null;
  promotion_starts_at: string | null;
  promotion_ends_at: string | null;
}

export const canAppendOnlineOrder = (order: Order) =>
  !!order.business_id &&
  (order.source === "app" || order.source == null) &&
  order.consumption_option === "entrega" &&
  order.payment_status === "pendente" &&
  order.payment_method === "entrega" &&
  !order.payment_proof_url &&
  ["novo", "confirmado", "em_preparacao", "na_cozinha"]
    .includes(order.status);

const rpc = supabase.rpc.bind(supabase) as unknown as (
  fn: string,
  args: Record<string, unknown>
) => Promise<{
  data: unknown;
  error: { message: string } | null;
}>;

const money = (n: number) =>
  n.toLocaleString("pt-PT") + " FCFA";

const priceOf = getMenuPrice;

export function AddOrderItemsDialog({
  order,
}: {
  order: Order;
}) {
  const qc = useQueryClient();
  const submitting = useRef(false);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [quantities, setQuantities] =
    useState<Record<string, number>>({});
  const [expectedOrderTotal, setExpectedOrderTotal] =
    useState(order.total);

  const menuQuery = useQuery({
    queryKey: ["append-order-menu", order.business_id],
    enabled: open,
    staleTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("menu_items")
        .select("*")
        .eq("business_id", order.business_id)
        .order("name");

      if (error) throw error;

      return (data ?? []) as unknown as MenuItem[];
    },
  });

  const menu = (menuQuery.data ?? [])
    .filter(item => item.is_orderable);

  const filtered = menu.filter(item =>
    item.name.toLowerCase().includes(search.toLowerCase())
  );

  const selected = menu.filter(
    item => (quantities[item.id] ?? 0) > 0
  );

  const addition = selected.reduce(
    (sum, item) =>
      sum + priceOf(item) * quantities[item.id], 0
  );

  const deliveryFee = Number(order.delivery_fee ?? 0);
  const changed = order.total !== expectedOrderTotal;

  const invalidSelection = Object.entries(quantities)
    .some(([id, qty]) =>
      qty > 0 && !menu.some(item => item.id === id)
    );

  const mutation = useMutation({
    retry: false,
    mutationFn: async () => {
      const { error } = await rpc(
        "append_online_order_items",
        {
          p_order_id: order.id,
          p_items: selected.map(item => ({
            menu_item_id: item.id,
            qty: quantities[item.id],
          })),
          p_expected_total: addition,
          p_expected_order_total: expectedOrderTotal,
        }
      );

      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      setOpen(false);
      setQuantities({});
      setSearch("");
      toast.success("Produtos adicionados ao pedido.");

      for (const key of [
        "business-orders",
        "customer-orders",
        "orders",
        "order-history",
        "restaurant-preparation",
        "append-order-menu",
        "menu-para-manual",
        "business",
      ]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (error: Error) => {
      toast.error(error.message);
      void menuQuery.refetch();
      void qc.invalidateQueries({
        queryKey: ["business-orders"]
      });
      void qc.invalidateQueries({
        queryKey: ["customer-orders"]
      });
    },
    onSettled: () => {
      submitting.current = false;
    },
  });

  if (!canAppendOnlineOrder(order) && !open) {
    return null;
  }

  const changeQuantity = (item: MenuItem, delta: number) => {
    const maximum = item.track_stock
      ? Math.min(99, item.stock_qty ?? 0)
      : 99;

    setQuantities(current => ({
      ...current,
      [item.id]: Math.max(
        0,
        Math.min(maximum, (current[item.id] ?? 0) + delta)
      ),
    }));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={value => {
        if (submitting.current) return;

        if (value) {
          setExpectedOrderTotal(order.total);
          setSearch("");
          setQuantities({});
        }

        setOpen(value);
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="w-full gap-2"
        >
          <Plus className="h-4 w-4" />
          Adicionar produtos
        </Button>
      </DialogTrigger>

      <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            Adicionar ao pedido #{order.order_number}
          </DialogTitle>
        </DialogHeader>

        <p className="text-sm text-muted-foreground">
          Os produtos serão adicionados à mesma entrega,
          sem uma nova taxa de transporte.
        </p>

        <div className="relative">
          <Search className="absolute left-3 top-3 h-4 w-4" />
          <Input
            className="pl-9"
            placeholder="Pesquisar produtos..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        {menuQuery.isPending && (
          <Loader2 className="mx-auto animate-spin" />
        )}

        {menuQuery.isError && (
          <Button onClick={() => void menuQuery.refetch()}>
            Tentar novamente
          </Button>
        )}

        {!menuQuery.isPending &&
          !menuQuery.isError &&
          filtered.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Nenhum produto disponível.
          </p>
        )}

        <div className="space-y-2 max-h-[35vh] overflow-y-auto">
          {filtered.map(item => {
            const qty = quantities[item.id] ?? 0;
            const price = priceOf(item);
            const maximum = item.track_stock
              ? Math.min(99, item.stock_qty ?? 0)
              : 99;

            return (
              <div
                key={item.id}
                className="flex items-center gap-3 rounded-xl border p-3"
              >
                {item.photo_url && (
                  <img
                    src={item.photo_url}
                    alt=""
                    className="h-12 w-12 rounded-lg object-cover"
                  />
                )}

                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {item.name}
                  </p>

                  {price < item.price && (
                    <p className="text-xs line-through text-muted-foreground">
                      {money(item.price)}
                    </p>
                  )}

                  <p className="text-sm text-primary">
                    {money(price)}
                  </p>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  disabled={!qty || mutation.isPending}
                  aria-label={"Diminuir " + item.name}
                  onClick={() => changeQuantity(item, -1)}
                >
                  <Minus className="h-4 w-4" />
                </Button>

                <span>{qty}</span>

                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  disabled={qty >= maximum || mutation.isPending}
                  aria-label={"Adicionar " + item.name}
                  onClick={() => changeQuantity(item, 1)}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            );
          })}
        </div>

        <div className="border-t pt-3 space-y-2 text-sm">
          <div className="flex justify-between">
            <span>Produtos anteriores</span>
            <span>{money(order.total)}</span>
          </div>

          <div className="flex justify-between">
            <span>Produtos adicionais</span>
            <span>{money(addition)}</span>
          </div>

          <div className="flex justify-between">
            <span>Taxa de entrega</span>
            <span>{money(deliveryFee)}</span>
          </div>

          <div className="flex justify-between font-bold text-lg">
            <span>Novo total</span>
            <span>
              {money(order.total + addition + deliveryFee)}
            </span>
          </div>
        </div>

        {changed && (
          <p className="text-sm text-destructive">
            O pedido foi alterado. Fecha e abre novamente.
          </p>
        )}

        <Button
          className="w-full"
          disabled={
            !selected.length ||
            invalidSelection ||
            menuQuery.isError ||
            changed ||
            mutation.isPending ||
            !canAppendOnlineOrder(order)
          }
          onClick={() => {
            if (submitting.current) return;
            submitting.current = true;
            mutation.mutate();
          }}
        >
          {mutation.isPending && (
            <Loader2 className="h-4 w-4 animate-spin" />
          )}
          Confirmar produtos adicionais
        </Button>
      </DialogContent>
    </Dialog>
  );
}
