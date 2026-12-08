import { expect, it, vi } from "vitest";
import { createGroqNarrator } from "../../supabase/functions/_shared/itudoo-ai-groq";
import { explainReport } from "../../supabase/functions/_shared/itudoo-ai-provider";

it("sends only projected commercial metrics and uses the selected language", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({
    choices: [{ message: { content: "Vérifiez les ventes de la période précédente." } }],
    usage: { prompt_tokens: 30, completion_tokens: 12 },
  }));
  try {
    const result = await explainReport({ sales: { recorded_sales: 500, privateField: "private data" } },
      "fr", createGroqNarrator("synthetic-key", "test-model"));
    expect(result.mode).toBe("provider");
    const body = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(body.messages[0].content).toContain("French");
    expect(JSON.parse(body.messages[1].content).sales.recorded_sales).toBe(500);
    expect(body.messages[1].content).not.toContain("private data");
  } finally {
    fetch.mockRestore();
  }
});

it("preserves the deterministic report when Groq rejects a request", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 429 }));
  try {
    const result = await explainReport({ sales: { recorded_sales: 500 } },
      "pt", createGroqNarrator("synthetic-key", "test-model"));
    expect(result.mode).toBe("deterministic");
    expect(result.data.sales.recorded_sales).toBe(500);
  } finally {
    fetch.mockRestore();
  }
});
