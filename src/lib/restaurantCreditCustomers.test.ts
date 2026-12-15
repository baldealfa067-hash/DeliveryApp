import { describe, expect, it } from "vitest";
import { creditCustomersFromEntries, matchesCreditCustomer } from "./restaurantCreditCustomers";

const entry = (name: string, phone: string | null, total: number, paid_amount = 0) => ({
  customer_name: name, customer_phone: phone, total, paid_amount,
});

describe("existing restaurant credit customers", () => {
  it("keeps each number separate, combining outstanding balances only for that number", () => {
    const customers = creditCustomersFromEntries([
      entry("João", "+245 (955) 111-111", 3000, 1500),
      entry("João Silva", "+245955111111", 5000, 2000),
      entry("João", "+245955222222", 8000, 8000),
      entry("João", null, 5000),
    ]);
    expect(customers).toEqual([
      { name: "João", phone: "+245955111111", balance: 4500, names: ["João", "João Silva"] },
      { name: "João", phone: "+245955222222", balance: 0, names: ["João"] },
    ]);
    expect(matchesCreditCustomer(customers[0], "joao silva")).toBe(true);
    expect(matchesCreditCustomer(customers[0], "955 222 222")).toBe(false);
    expect(matchesCreditCustomer(customers[1], "955 222-222")).toBe(true);
  });
});
