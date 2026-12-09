import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

type SubmitArgs = Database["public"]["Functions"]["submit_restaurant_pos_order"]["Args"];

export type PosQueueScope = { businessId: string; operatorId: string };
export type QueuedPosOrder = {
  args: SubmitArgs;
  itemsLabel: string;
  createdAt: number;
  error?: string;
};

type Submission = { status: "sent"; orderId: string } | { status: "pending" } | { status: "rejected" };
const pending: Submission = { status: "pending" };
const storagePrefix = "itudoo:pos-queue:";
export const posQueueChanged = "itudoo:pos-queue-changed";
const inFlight = new Map<string, Promise<Submission>>();

function scopePrefix(scope: PosQueueScope) {
  return `${storagePrefix}${scope.businessId}:${scope.operatorId}:`;
}

function storageKey(args: SubmitArgs) {
  return scopePrefix({ businessId: args.p_business_id, operatorId: args.p_operator_id }) + args.p_request_id;
}

export function readPosQueue(scope: PosQueueScope): QueuedPosOrder[] {
  const orders: QueuedPosOrder[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key?.startsWith(scopePrefix(scope))) continue;
    const value = localStorage.getItem(key);
    if (!value) continue;
    try {
      const order = JSON.parse(value) as QueuedPosOrder;
      if (storageKey(order.args) === key) orders.push(order);
    } catch {
      // A damaged record cannot be sent as an order.
    }
  }
  return orders.sort((a, b) => a.createdAt - b.createdAt);
}

export function savePosOrder(order: QueuedPosOrder) {
  localStorage.setItem(storageKey(order.args), JSON.stringify(order));
  window.dispatchEvent(new Event(posQueueChanged));
}

export function removePosOrder(order: QueuedPosOrder) {
  localStorage.removeItem(storageKey(order.args));
  window.dispatchEvent(new Event(posQueueChanged));
}

async function sendPosOrder(order: QueuedPosOrder): Promise<Submission> {
  const controller = new AbortController();
  const deadline = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const { data, error, status } = await supabase
      .rpc("submit_restaurant_pos_order", order.args).abortSignal(controller.signal);
    if (!error && data) {
      removePosOrder(order);
      return { status: "sent", orderId: data };
    }
    if (!error || !status || status >= 500 || [401, 403, 408, 425, 429].includes(status)) return pending;

    // Another tab may already have cleared the same request.
    if (localStorage.getItem(storageKey(order.args))) {
      savePosOrder({ ...order, error: error.message });
    }
    return { status: "rejected" };
  } catch {
    return pending;
  } finally {
    window.clearTimeout(deadline);
  }
}

export function submitPosOrder(order: QueuedPosOrder): Promise<Submission> {
  if (!navigator.onLine) return Promise.resolve(pending);
  const key = storageKey(order.args);
  const existing = inFlight.get(key);
  if (existing) return existing;
  const request = sendPosOrder(order).finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}
