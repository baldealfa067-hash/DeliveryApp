export type OnlineOrder = {
  id: string; order_number: number; status: string; consumption_option: string;
  total: number; payment_method: string; payment_status: string; created_at: string;
  items: { name: string; qty: number }[]; payment_proof_ref: string | null;
};

export function nextOnlineOrderStatus(order: Pick<OnlineOrder, "status" | "payment_method" | "payment_status" | "consumption_option">) {
  if (order.payment_method === "online" && order.payment_status !== "validado") return null;
  switch (order.status) {
    case "novo": return "confirmado";
    case "confirmado": return "em_preparacao";
    case "em_preparacao":
    case "na_cozinha": return "pronto";
    case "pronto": return ["para_levar", "comer_no_local"].includes(order.consumption_option) ? "concluido" : null;
    default: return null;
  }
}

export function onlineOrderCsv(headers: readonly string[], rows: readonly (readonly (string | number)[])[]) {
  const quote = (value: string | number) => {
    const s = String(value);
    const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return "\ufeff" + [headers, ...rows].map((row) => row.map(quote).join(";")).join("\r\n");
}

export function strongEnoughForOnlineAccount(password: string) {
  return password.trim().length >= 8 && new TextEncoder().encode(password).length <= 72;
}
