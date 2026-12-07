import { describe, expect, it, vi } from "vitest";
import { explainReport, projectReport, type ReportNarrator } from "../../supabase/functions/_shared/itudoo-ai-provider";

describe("the iTudoo AI provider boundary", () => {
  it("forwards only numeric, approved aggregates", async () => {
    const report = { sales: { recorded_sales: 5000, order_count: 2, name: "private" },
      customer_debt: { current_outstanding: 300, customer_phone: "private" }, business_id: "private" };
    const narrator: ReportNarrator = {
      explain: vi.fn(async () => ({ text: "Resumo", inputTokens: 20, outputTokens: 2 })),
    };
    const result = await explainReport(report, "fr", narrator);
    expect(result.mode).toBe("provider");
    expect(projectReport(report).sales.recorded_sales).toBe(5000);
    expect(JSON.stringify(result)).not.toContain("private");
    expect(narrator.explain).toHaveBeenCalledWith(expect.objectContaining({ locale: "fr", maxOutputTokens: 350 }));
  });
  it("returns deterministic values if the provider fails", async () => {
    const narrator = { explain: vi.fn().mockRejectedValue(new Error("Unavailable")) };
    const result = await explainReport({ profit: { gross_profit: null } }, "pt", narrator);
    expect(result.mode).toBe("deterministic");
    expect(result.data.profit.gross_profit).toBeNull();
  });
});
