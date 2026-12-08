import { expect, it, vi } from "vitest";
import { answerWhatsAppQuestion } from "../../supabase/functions/_shared/itudoo-ai-whatsapp-reply";

const now = () => new Date("2026-12-08T10:00:00Z");

it("uses the previous topic for a follow-up and suppresses duplicate replies", async () => {
  const report = vi.fn()
    .mockResolvedValueOnce({ previous_topic: "sales" })
    .mockResolvedValueOnce({ recorded_sales: 750 })
    .mockResolvedValueOnce({ previous_topic: "sales" })
    .mockResolvedValueOnce(null);
  const send = vi.fn();
  for (let run = 0; run < 2; run++) {
    await answerWhatsAppQuestion("message", "245955000000", "E ontem?", { report, send, now });
  }
  expect(report).toHaveBeenCalledWith("245955000000", "message", "sales", "2026-12-07", "2026-12-07");
  expect(send).toHaveBeenCalledExactlyOnceWith("245955000000", expect.stringContaining("750 CFA"));
});

it("does not send any reply to a phone without an authorized link", async () => {
  const report = vi.fn().mockResolvedValue(null);
  const send = vi.fn();
  await answerWhatsAppQuestion("message", "245955000000", "Quanto vendi hoje?", { report, send, now });
  expect(report).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
});

it.each([
  ["Combien ai-je vendu aujourd’hui ?", "2026-12-08", "Ventes enregistrées"],
  ["Et hier ?", "2026-12-07", "Ventes enregistrées"],
  ["How much did I sell today?", "2026-12-08", "Recorded sales"],
  ["And yesterday?", "2026-12-07", "Recorded sales"],
  ["Quanto vendi este mês?", "2026-12-01", "Vendas registadas"],
])("answers %s using the language and period of the question", async (question, start, label) => {
  const report = vi.fn()
    .mockResolvedValueOnce({ previous_topic: "sales" })
    .mockResolvedValueOnce({ recorded_sales: 750 });
  const send = vi.fn();
  await answerWhatsAppQuestion("message", "245955000000", question, { report, send, now });
  expect(report).toHaveBeenLastCalledWith("245955000000", "message", "sales", start, expect.any(String));
  expect(send).toHaveBeenCalledExactlyOnceWith("245955000000", expect.stringContaining(label));
});

it.each([["Oi", "Olá"], ["Bonjour", "Bonjour"], ["Hello", "Hello"]])("answers the greeting %s", async (question, greeting) => {
  const send = vi.fn();
  await answerWhatsAppQuestion("message", "245955000000", question, {
    report: vi.fn().mockResolvedValue({}), send, now,
  });
  expect(send).toHaveBeenCalledExactlyOnceWith("245955000000", expect.stringContaining(greeting));
});

it.each([
  ["Poderia sugerir melhorias?", "Sugestão"],
  ["Des conseils pour améliorer ?", "Suggestion"],
  ["Can you suggest improvements?", "Suggestion"],
])("answers an improvement request with a grounded suggestion when Groq fails", async (question, label) => {
  const report = vi.fn()
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ stock: { out_of_stock_products: 3 } });
  const explain = vi.fn().mockRejectedValue(new Error("provider unavailable"));
  const send = vi.fn();
  await answerWhatsAppQuestion("message", "245955000000", question, { report, send, explain, now });
  expect(report).toHaveBeenLastCalledWith("245955000000", "message", "all", "2026-12-08", "2026-12-08");
  expect(explain).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledExactlyOnceWith("245955000000", expect.stringContaining(label));
});
