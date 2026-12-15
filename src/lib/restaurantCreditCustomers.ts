import { searchKey } from "@/lib/searchKey";

export type CreditCustomerEntry = {
  customer_name: string;
  customer_phone: string | null;
  total: number;
  paid_amount: number;
};

export const creditPhone = (phone: string | null | undefined) => phone?.trim().replace(/[\s()-]/g, "") || "";
export const validCreditPhone = (phone: string) => /^[+]?[0-9]{7,15}$/.test(phone);

export function creditCustomersFromEntries(entries: CreditCustomerEntry[]) {
  const customers = new Map<string, { phone: string; name: string; names: string[]; balance: number }>();
  for (const entry of entries) {
    const phone = creditPhone(entry.customer_phone);
    if (!validCreditPhone(phone)) continue;
    const balance = entry.total - entry.paid_amount;
    const existing = customers.get(phone);
    if (existing) {
      existing.balance += balance;
      if (!existing.names.includes(entry.customer_name)) existing.names.push(entry.customer_name);
    } else {
      customers.set(phone, { phone, name: entry.customer_name, names: [entry.customer_name], balance });
    }
  }
  return [...customers.values()].sort((a, b) => a.name.localeCompare(b.name) || a.phone.localeCompare(b.phone));
}

export function matchesCreditCustomer(customer: { phone: string; names: string[] }, search: string) {
  if (!search.trim()) return true;
  const phoneQuery = creditPhone(search).replace(/^\+/, "");
  return (Boolean(phoneQuery) && /^\d+$/.test(phoneQuery) && customer.phone.includes(phoneQuery))
    || customer.names.some((name) => searchKey(name).includes(searchKey(search)));
}
