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
  const print = (kind: "kitchen" | "bar" | "receipt") => {
    const receipt = kind === "receipt";
    const title = receipt ? t("orderPrint.receipt") : kind === "bar" ? t("orderPrint.bar") : t("orderPrint.kitchen");
    const items = receipt ? order.items : order.items.filter((_, index) => selection.includes(index));
    const rows: PrintRow[] = items.map((item) => ({
      label: `${item.qty} × ${item.name}`,
      value: formatCFA(item.qty * item.price),
      detail: [`${t("orderPrint.unitPrice")} ${formatCFA(item.price)}`,
        item.complimentary && t("orderPrint.complimentary")].filter(Boolean).join(" · "),
    }));
    if (order.notes && !receipt) rows.push({ label: t("orderTracking.notes"), detail: order.notes });
    if (!receipt && items.length < order.items.length) {
      rows.push({ label: t("orderPrint.selectedTotal"), value: formatCFA(items.reduce((sum, item) => sum + item.price * item.qty, 0)) });
    }
    if (receipt && temTaxaDeEntrega(order.consumption_option, order.delivery_fee)) {
      rows.push({ label: t("orderTotals.deliveryFee"), value: formatCFA(order.delivery_fee) });
    }
    const paid = receipt && order.payment_status === "validado";
    try {
      printTicket(title, {
        business: { ...business, name: business.name || order.business_name },
        meta: [
          (receiptOrderNumbers ?? [order.order_number]).map((number) => `#${number}`).join(" · "),
          new Date(order.created_at).toLocaleString(i18n.language, { timeZone: "Africa/Bissau" }),
          ...(order.table_number ? [t("manualOrder.table", { number: order.table_number })] : []),
        ],
        rows,
        total: {
          label: t(receipt && !paid ? "orderPrint.amountDue" : "orderTracking.total"),
          value: formatCFA(receipt ? receiptTotal ?? totalAPagar(order.total, order.consumption_option, order.delivery_fee) : order.total),
        },
        payment: receiptDetails,
        footer: paid ? { message: t("orderPrint.visitAndReview"), url: customerUrl } : undefined,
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
      <fieldset className="space-y-1">
        <legend className="mb-1 text-xs text-muted-foreground">{t("orderPrint.selectItems")}</legend>
        {order.items.map((item, index) => (
          <label key={index} className="flex min-h-9 items-center gap-2 text-sm">
            <input type="checkbox" checked={selection.includes(index)}
              onChange={(event) => {
                const checked = event.target.checked;
                setSelection((previous) => checked ? [...previous, index] : previous.filter((value) => value !== index));
              }} />
            <span>{item.qty} × {item.name}</span>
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
