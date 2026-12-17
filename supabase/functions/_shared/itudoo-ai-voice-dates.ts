// Tool arguments are Bissau business-day labels, never arbitrary time bounds.
// Accept a model's UTC timestamp spelling for a valid day; server sets its own 08:00 bounds.
export function voiceToolDay(input: unknown): string | null | undefined {
  if (input === null) return null;
  if (typeof input !== "string") return undefined;
  const m=/^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|\+00:00))?$/.exec(input);
  if (!m) return undefined;
  const day=m[1], time=Date.parse(day+"T08:00:00Z");
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===day?day:undefined;
}
