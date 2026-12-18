export const CHUNK_RETRY_KEY = "bornaal:chunk-retry";

const CHUNK_ERROR_PATTERNS = [
  "Failed to fetch dynamically imported module",
  "Importing a module script failed",
  "error loading dynamically imported module",
  "dynamically imported module",
  "Loading chunk",
  "Unable to preload CSS",
];

export const isChunkLoadError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : String(error ?? "");
  return CHUNK_ERROR_PATTERNS.some((p) => message.includes(p));
};

export const CHUNK_RETRY_COOLDOWN_MS = 10 * 60 * 1000;

export const handleChunkError = (): boolean => {
  try {
    const previous = sessionStorage.getItem(CHUNK_RETRY_KEY);
    const at = Date.now();
    const last = previous === null ? NaN : Number(previous);
    // A bootstrap only proves the entry bundle loaded, not the lazy route.
    // Keep the marker across document reloads and duplicate error events.
    if (previous === "1" || (Number.isFinite(last) && at - last < CHUNK_RETRY_COOLDOWN_MS)) return false;
    const marker = String(at);
    sessionStorage.setItem(CHUNK_RETRY_KEY, marker);
    // Without a persisted guard, never reload automatically.
    if (sessionStorage.getItem(CHUNK_RETRY_KEY) !== marker) return false;
    window.location.reload();
    return true;
  } catch {
    return false;
  }
};

export const reloadAfterUserClick = () => {
  try {
    // The next page must not auto-reload again if this manual attempt fails.
    sessionStorage.setItem(CHUNK_RETRY_KEY, String(Date.now()));
  } catch {
    // A user click may reload even when storage isn't available.
  }
  window.location.reload();
};

export const installGlobalChunkErrorHandler = () => {
  const handler = (error: unknown) => {
    if (isChunkLoadError(error)) handleChunkError();
  };
  const onError = (event: ErrorEvent) => handler(event.error ?? event.message);
  const onRejection = (event: PromiseRejectionEvent) => handler(event.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
};