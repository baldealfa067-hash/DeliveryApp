import { describe, expect, it } from "vitest";
import { canAppendOnlineOrder } from "./AddOrderItemsDialog";
import type { Order } from "@/hooks/useOrders";

const order = { business_id: "restaurant", source: "app", consumption_option: "entrega",
  payment_status: "pendente", payment_method: "entrega", payment_proof_url: null,
  status: "novo" } as Order;

describe("eligibility for additional products", () => {
  it("allows a customer's online order with an explicit source", () => {
    expect(canAppendOnlineOrder(order)).toBe(true);
    expect(canAppendOnlineOrder({ ...order, source: undefined })).toBe(false);
  });
  it.each(["comer_no_local", "para_levar", "entrega"])("allows staff to extend an open manual %s order", consumption_option => {
    const manual = { ...order, source: "manual", status: "confirmado", consumption_option };
    expect(canAppendOnlineOrder(manual, true)).toBe(true);
    expect(canAppendOnlineOrder(manual)).toBe(false);
  });
  it.each(["cancelado", "concluido", "entregue", "a_caminho"])("blocks %s orders", status => {
    expect(canAppendOnlineOrder({ ...order, status }, true)).toBe(false);
    expect(canAppendOnlineOrder({ ...order, source: "manual", status }, true)).toBe(false);
  });
  it("blocks payment validation and submitted proofs", () => {
    expect(canAppendOnlineOrder({ ...order, payment_status: "validado" }, true)).toBe(false);
    expect(canAppendOnlineOrder({ ...order, payment_proof_url: "proof" }, true)).toBe(false);
    expect(canAppendOnlineOrder({ ...order, payment_method: "online" }, true)).toBe(false);
  });
  it("allows a ready counter order while retaining the online preparation cutoff", () => {
    expect(canAppendOnlineOrder({ ...order, source: "manual", status: "pronto" }, true)).toBe(true);
    expect(canAppendOnlineOrder({ ...order, status: "pronto" })).toBe(false);
  });
});
