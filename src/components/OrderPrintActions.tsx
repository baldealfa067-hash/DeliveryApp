import { useRestaurantPrint } from "@/components/RestaurantPrintContext";
import { printTicket, type PrintRow } from "@/lib/restaurantPrint";
import { useState } from "react";
import { Printer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { temTaxaDeEntrega, totalAPagar } from "@/components/OrderTotals";
import type { Order } from "@/hooks/useOrders";
import { formatCFA } from "@/lib/format";

const serviceTypes: Record<string, string> = {
  comer_no_local: "businessDetail.consumption.eatIn",
  para_levar: "businessDetail.consumption.takeAway",
  entrega: "businessDetail.consumption.delivery",
};

export function OrderPrintActions({ order, receiptOnly, receiptOrderNumbers, hideReceipt, receiptDetails, receiptTotal }: {
  order: Order;
  receiptOnly?: boolean;
  receiptOrderNumbers?: number[];
  hideReceipt?: boolean;
  receiptDetails?: PrintRow[];
  receiptTotal?: number;
}) {
  const { t, i18n } = useTranslation();
  const { business, customerUrl } = useRestaurantPrint();
  const [selection, setSelection] = useState<number[]>([]);
  const latestAddition = order.items
    .map(item => item.added_at)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);

  const additionalIndexes = order.items.flatMap(
    (item, index) =>
      latestAddition && item.added_at === latestAddition
        ? [index]
        : []
  );

  const print = (kind: "kitchen" | "bar" | "receipt") => {
    const receipt = kind === "receipt";
    const title = receipt ? t("orderPrint.receipt") : kind === "bar" ? t("orderPrint.bar") : t("orderPrint.kitchen");
    const table = order.table_number ? t("manualOrder.table", { number: order.table_number }) : undefined;
    const date = new Date(order.created_at).toLocaleString(i18n.language, { timeZone: "Africa/Bissau" });
    if (!receipt) {
      const items = order.items.filter((_, index) => selection.includes(index));
      if (!items.length) return;
      const serviceType = serviceTypes[order.consumption_option];
      const notes = order.notes?.trim();
      try {
        printTicket(title, {
          business: { name: business.name || order.business_name },
          service: {
            reference: [table ?? (serviceType ? t(serviceType) : undefined), `#${order.order_number}`].filter(Boolean).join(" · "),
            priceLabel: t("orderPrint.unitPrice"),
            notes: notes ? { label: t("orderTracking.notes"), text: notes } : undefined,
          },
          meta: [date],
          rows: items.map((item) => ({
            label: item.name,
            quantity: item.qty,
            value: formatCFA(item.price),
          })),
          total: {
            label: t("orderPrint.productsTotal"),
            value: formatCFA(
              items.reduce(
                (sum, item) => sum + item.qty * item.price,
                0
              )
            ),
          },
        });
      } catch {
        toast.error(t("orderPrint.failed"));
      }
      return;
    }

    const rows: PrintRow[] = order.items.map((item) => ({
      label: `${item.qty} × ${item.name}`,
      value: formatCFA(item.qty * item.price),
      detail: [`${t("orderPrint.unitPrice")} ${formatCFA(item.price)}`,
        item.complimentary && t("orderPrint.complimentary")].filter(Boolean).join(" · "),
    }));
    if (temTaxaDeEntrega(order.consumption_option, order.delivery_fee)) {
      rows.push({ label: t("orderTotals.deliveryFee"), value: formatCFA(order.delivery_fee) });
    }
    const paid = order.payment_status === "validado";
    try {
      printTicket(title, {
        business: { ...business, name: business.name || order.business_name },
        meta: [
          (receiptOrderNumbers ?? [order.order_number]).map((number) => `#${number}`).join(" · "),
          date,
          ...(table ? [table] : []),
        ],
        rows,
        total: {
          label: t(!paid ? "orderPrint.amountDue" : "orderTracking.total"),
          value: formatCFA(receiptTotal ?? totalAPagar(order.total, order.consumption_option, order.delivery_fee)),
        },
        payment: receiptDetails,
        footer: paid ? { title: t("orderPrint.thankYou"), message: t("orderPrint.visitAndReview"), url: customerUrl } : undefined,
      });
    } catch {
      toast.error(t("orderPrint.failed"));
    }
  };

  if (receiptOnly) {
    return <Button type="button" variant="outline" size="sm" onClick={() => print("receipt")}>
      {t("restaurantGroup.receipt")}
    </Button>;
  }

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <p className="flex items-center gap-2 text-sm font-semibold"><Printer className="h-4 w-4" aria-hidden="true" />{t("orderPrint.title")}</p>
      {additionalIndexes.length > 0 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setSelection(additionalIndexes)}
        >
          Selecionar últimos produtos adicionais
        </Button>
      )}
      <fieldset className="space-y-1">
        <legend className="mb-1 text-xs text-muted-foreground">{t("orderPrint.selectItems")}</legend>
        {order.items.map((item, index) => (
          <label key={index} className="flex min-h-9 items-center gap-2 text-sm">
            <input type="checkbox" checked={selection.includes(index)}
              onChange={(event) => {
                const checked = event.target.checked;
                setSelection((previous) => checked ? [...previous, index] : previous.filter((value) => value !== index));
              }} />
            <span>
              {item.qty} × {item.name}
              {item.added_at && (
                <span className="ml-2 text-xs font-medium text-primary">
                  Adicional
                </span>
              )}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={!selection.length} onClick={() => print("kitchen")}>{t("orderPrint.kitchen")}</Button>
        <Button type="button" size="sm" variant="outline" disabled={!selection.length} onClick={() => print("bar")}>{t("orderPrint.bar")}</Button>
        {!hideReceipt && (
          <Button type="button" size="sm" variant="outline" onClick={() => print("receipt")}>{t("orderPrint.receipt")}</Button>
        )}
      </div>
    </div>
  );
}
