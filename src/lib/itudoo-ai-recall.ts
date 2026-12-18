import type { AiLanguage } from "./itudoo-ai-pilot-locale";

// Narrow read-only routing. An order, purchase or sales question about
// yesterday must still go to its normal tool, not to the chat archive.
export function recallDay(text: string, now = new Date()): string | null {
  const message = text.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[’]/gu, "'").replace(/[?!.,]+$/gu, "").replace(/\s+/gu, " ").trim();
  const match = message.match(/^(?:do que (?:e que )?falamos|sobre o que falamos|o que conversamos|o que falamos|o que tinhamos conversado|relembra(?:-me)? (?:a conversa|o que falamos)|mostra(?:-me)? a conversa (?:de )?|what did we (?:talk about|discuss)|show (?:me )?(?:our |the )?conversation (?:from )?|de quoi avons-nous parle|de quoi on a parle|qu'est-ce qu'on a dit|montre(?:-moi)? la conversation (?:d')?)\s*(hoje|ontem|anteontem|today|yesterday|the day before yesterday|aujourd'hui|hier|avant-hier|\d{4}-\d{2}-\d{2})$/u);
  if (!match) return null;
  const value = match[1];
  if (/^\d/u.test(value)) {
    const date = new Date(value + "T00:00:00Z");
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value ? value : null;
  }
  const parts = new Intl.DateTimeFormat("en", { timeZone: "Africa/Bissau", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(p => p.type === type)?.value);
  const offset = ["anteontem", "the day before yesterday", "avant-hier"].includes(value) ? 2 : ["ontem", "yesterday", "hier"].includes(value) ? 1 : 0;
  return new Date(Date.UTC(part("year"), part("month") - 1, part("day") - offset)).toISOString().slice(0, 10);
}

const labels = {
  pt: { off: "Ativa o Histórico para eu poder consultar novas conversas. As conversas anteriores à ativação não são recuperadas.", empty: "Não encontrei conversas guardadas em", intro: "Aqui estão os trechos mais recentes guardados em", you: "Tu", fail: "Não consegui consultar o histórico. Tenta novamente." },
  fr: { off: "Active l’historique pour retrouver les nouvelles conversations. Les conversations antérieures à l’activation ne sont pas récupérées.", empty: "Je n’ai trouvé aucune conversation enregistrée le", intro: "Voici les derniers extraits enregistrés le", you: "Toi", fail: "Je n’ai pas pu consulter l’historique. Réessaie." },
  en: { off: "Turn on History to look up new conversations. Chats from before it was turned on cannot be recovered.", empty: "I found no saved conversations on", intro: "Here are the latest saved excerpts from", you: "You", fail: "I couldn’t read the history. Try again." },
};

export function recallReply(value: unknown, locale: AiLanguage, day: string): string {
  const copy = labels[locale];
  if (!value || typeof value !== "object") return copy.fail;
  const data = value as { enabled?: unknown; items?: unknown };
  if (data.enabled === false) return copy.off;
  if (data.enabled !== true || !Array.isArray(data.items)) return copy.fail;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "Africa/Bissau" }).format(new Date(day + "T12:00:00Z"));
  const excerpts = data.items.slice(0, 4).flatMap(item =>
    item && typeof item.question === "string" && typeof item.answer === "string"
      ? [`${copy.you}: ${item.question.slice(0, 360)}\niTudoo AI: ${item.answer.slice(0, 460)}`] : []);
  return excerpts.length ? `${copy.intro} ${date}:\n\n${excerpts.join("\n\n")}` : `${copy.empty} ${date}.`;
}
