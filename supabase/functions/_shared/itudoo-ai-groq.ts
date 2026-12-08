import type { ReportNarrator } from "./itudoo-ai-provider.ts";

const languages: Record<string, string> = { pt: "Portuguese", fr: "French", en: "English", kri: "Guinea-Bissau Creole" };

export function createGroqNarrator(key: string, model: string): ReportNarrator {
  return {
    async explain({ report, locale, maxOutputTokens, signal }) {
      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        signal,
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          max_completion_tokens: maxOutputTokens,
          temperature: 0.2,
          messages: [
            { role: "system", content: `Reply in ${languages[locale] ?? languages.pt}. Explain the supplied restaurant metrics briefly and suggest one practical next step when justified. The official totals are displayed separately: do not restate numeric values, invent data, assume causes or treat null as zero. Distinguish current balances from period activity. Use plain text.` },
            { role: "user", content: JSON.stringify(report) },
          ],
        }),
      });
      if (!response.ok) throw new Error("Groq request failed");
      const result = await response.json();
      return {
        text: result.choices?.[0]?.message?.content ?? "",
        inputTokens: result.usage?.prompt_tokens,
        outputTokens: result.usage?.completion_tokens,
      };
    },
  };
}
