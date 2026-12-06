import { render, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OrderPrintActions } from "@/components/OrderPrintActions";
import { RestaurantPrintContext } from "@/components/RestaurantPrintContext";
import type { Order } from "@/hooks/useOrders";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "pt-PT" } }),
}));

describe("OrderPrintActions", () => {
  it("prints selected items for the bar and all items with the total on the receipt", () => {
    const append = document.body.appendChild.bind(document.body);
    const print = vi.fn();
    const frame = vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
      const result = append(node);
      if (node instanceof HTMLIFrameElement && node.contentWindow) {
        node.contentWindow.focus = vi.fn();
        node.contentWindow.print = print;
      }
      return result;
    });

    try {
      render(<RestaurantPrintContext.Provider value={{ name: "Restaurante", phone: "955123456", id: "restaurant" }}><OrderPrintActions order={{
        id: "order-1", order_number: 21, business_name: "Restaurante", created_at: "2026-12-02T10:00:00Z",
        items: [{ name: "Arroz", price: 1200, qty: 1 }, { name: "Sumo", price: 250, qty: 2 }, { name: "Água", price: 0, qty: 1, complimentary: true }],
        table_number: 5, total: 1700, consumption_option: "entrega", delivery_fee: 500, payment_status: "pendente",
      } as Order} /></RestaurantPrintContext.Provider>);

      const documentPrinted = () => document.querySelector<HTMLIFrameElement>("#restaurant-print-ticket")?.contentDocument;
      const ticket = () => documentPrinted()?.body.textContent;
      expect(screen.getByText("orderPrint.bar")).toBeDisabled();
      fireEvent.click(screen.getByLabelText("2 × Sumo"));
      fireEvent.click(screen.getByText("orderPrint.bar"));
      expect(ticket()).toContain("2 × Sumo");
      expect(ticket()).not.toContain("Arroz");
      expect(documentPrinted()?.querySelector(".rows .value")?.textContent).toMatch(/500\sCFA/);
      expect(ticket()).toMatch(/orderPrint.selectedTotal500\sCFA/);
      expect(ticket()).toMatch(/orderTracking.total1\s?700\sCFA/);
      expect(ticket()).not.toContain("Água");
      fireEvent.click(screen.getByText("orderPrint.receipt"));
      expect(ticket()).toContain("Arroz");
      expect(ticket()).toContain("manualOrder.table");
      expect(ticket()).toMatch(/ÁguaorderPrint.unitPrice 0\sCFA · orderPrint.complimentary/);
      expect(ticket()).toMatch(/2 × SumoorderPrint.unitPrice 250\sCFA500\sCFA/);
      expect(ticket()).toMatch(/orderPrint.amountDue2\s?200\sCFA/);
      expect(documentPrinted()?.querySelector("header")?.textContent).toContain("955123456");
      expect(documentPrinted()?.querySelector("footer a")?.textContent).toBe("itudoo.com");
      expect(print).toHaveBeenCalledTimes(2);
    } finally {
      frame.mockRestore();
      document.getElementById("restaurant-print-ticket")?.remove();
    }
  });
});
