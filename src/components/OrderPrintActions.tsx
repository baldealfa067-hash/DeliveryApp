import { useState } from "react";
import { Printer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { temTaxaDeEntrega, totalAPagar } from "@/components/OrderTotals";
import type { Order } from "@/hooks/useOrders";
import { formatCFA } from "@/lib/format";

export function printTicket(title: string, lines: string[]) {
  document.getElementById("restaurant-print-ticket")?.remove();
  const frame = document.createElement("iframe");
  frame.id = "restaurant-print-ticket";
  frame.title = title;
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;border:0";
  document.body.appendChild(frame);
  const page = frame.contentDocument;
  const target = frame.contentWindow;
  if (!page || !target) {
    frame.remove();
    throw new Error("Print frame unavailable");
  }
  page.title = title;
  const style = page.createElement("style");
  style.textContent = "body{font:14px monospace;margin:0;color:#000;background:#fff}@page{margin:8mm}h1{font-size:18px;margin:0 0 12px;overflow-wrap:anywhere}p{margin:6px 0;white-space:pre-wrap;overflow-wrap:anywhere;break-inside:avoid}";
  page.head.appendChild(style);
  const heading = page.createElement("h1");
  heading.textContent = title;
  page.body.appendChild(heading);
  for (const line of lines) {
    const paragraph = page.createElement("p");
    paragraph.textContent = line;
    page.body.appendChild(paragraph);
  }
  target.addEventListener("afterprint", () => frame.remove(), { once: true });
  try {
    target.focus();
    target.print();
  } catch (error) {
    frame.remove();
    throw error;
  }
}

export function OrderPrintActions({ order, receiptOnly, receiptOrderNumbers, hideReceipt, receiptDetails }: {
  order: Order;
  receiptOnly?: boolean;
  receiptOrderNumbers?: number[];
  hideReceipt?: boolean;
  receiptDetails?: string[];
}) {
  const { t, i18n } = useTranslation();
  const [selection, setSelection] = useState<number[]>([]);
  const print = (kind: "kitchen" | "bar" | "receipt") => {
    const receipt = kind === "receipt";
    const title = receipt ? t("orderPrint.receipt") : kind === "bar" ? t("orderPrint.bar") : t("orderPrint.kitchen");
    const items = receipt ? order.items : order.items.filter((_, index) => selection.includes(index));
    const lines = [
      order.business_name,
      `${(receiptOrderNumbers ?? [order.order_number]).map((number) => `#${number}`).join(" · ")} · ${new Date(order.created_at).toLocaleString(i18n.language)}`,
      order.table_number ? t("manualOrder.table", { number: order.table_number }) : null,
      "────────────",
      ...items.map((item) => {
        const itemLabel = `${item.qty} × ${item.name}`;
        const offerLabel = item.complimentary ? ` · ${t("orderPrint.complimentary")}` : "";

        const unitPrice = formatCFA(item.price);
        const subtotal = formatCFA(item.qty * item.price);
        return `${itemLabel}${offerLabel}\n${t("orderPrint.unitPrice")} ${unitPrice} · ${t("orderPrint.subtotal")} ${subtotal}`;
      }),
    ].filter((line): line is string => Boolean(line));
    if (order.notes && !receipt) lines.push(`${t("orderTracking.notes")} · ${order.notes}`);
    if (!receipt) {
      lines.push("────────────");
      if (items.length < order.items.length) {
        const selectedTotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
        lines.push(`${t("orderPrint.selectedTotal")} · ${formatCFA(selectedTotal)}`);
      }
      lines.push(`${t("orderTracking.total")} · ${formatCFA(order.total)}`);
    }
    if (receipt) {
      if (temTaxaDeEntrega(order.consumption_option, order.delivery_fee)) {
        lines.push(`${t("orderTotals.deliveryFee")} · ${formatCFA(order.delivery_fee)}`);
      }
      lines.push("────────────", `${t(order.payment_status === "validado" ? "orderTracking.total" : "orderPrint.amountDue")} · ${formatCFA(totalAPagar(order.total, order.consumption_option, order.delivery_fee))}`);
    }
    if (receipt && receiptDetails) lines.push(...receiptDetails);
    try {
      printTicket(title, lines);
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
