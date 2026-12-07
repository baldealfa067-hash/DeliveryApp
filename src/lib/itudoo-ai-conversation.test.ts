import { expect, it } from "vitest";
import { resolveQuestion } from "../../supabase/functions/_shared/itudoo-ai-conversation";

const selected = { topic: "all" as const, from: "2026-12-07", to: "2026-12-07" };

it("keeps the report topic on a follow-up and uses Bissau business dates supplied by the caller", () => {
  const first = resolveQuestion("Quanto vendi ontem?", "2026-12-07", selected);
  expect(first).toEqual({ topic: "sales", from: "2026-12-06", to: "2026-12-06" });
  expect(resolveQuestion("E no mês passado?", "2026-12-07", selected, first!))
    .toEqual({ topic: "sales", from: "2026-11-01", to: "2026-11-30" });
  expect(resolveQuestion("Olá", "2026-12-07", selected)).toBeNull();
});
