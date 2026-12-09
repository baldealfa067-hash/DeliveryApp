const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const pendingKey = "itudoo:pending-table-order";
const pendingDuration = 30 * 60 * 1000;
const publicHosts = ["www.itudoo.com", "itudoo.com"];

export const tableOrderPath = (businessId: string | undefined, token: string) =>
  businessId && uuid.test(businessId) && uuid.test(token) ? `/loja/${businessId}?mesa=${token}` : null;

export function parseTableOrderLink(value: string): string | null {
  try {
    const url = new URL(value, window.location.origin);
    const official = url.protocol === "https:" && window.location.protocol === "https:"
      && publicHosts.includes(url.host) && publicHosts.includes(window.location.host);
    if (url.origin !== window.location.origin && !official) return null;
    const businessId = /^\/loja\/([^/]+)\/?$/.exec(url.pathname)?.[1];
    return tableOrderPath(businessId, url.searchParams.get("mesa") ?? "");
  } catch {
    return null;
  }
}

export function androidTableOrderIntent(path: string): string | null {
  const tablePath = parseTableOrderLink(path);
  if (!tablePath) return null;
  const url = new URL(tablePath, window.location.origin);
  url.searchParams.set("abrir", "app");
  const scheme = url.protocol.slice(0, -1);
  const target = `${url.host}${url.pathname}${url.search}`;
  const fallback = encodeURIComponent(url.href);
  return `intent://${target}#Intent;scheme=${scheme};action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=${fallback};end`;
}

export function savePendingTableOrder(path: string) {
  try {
    localStorage.setItem(pendingKey, JSON.stringify({ path, expires: Date.now() + pendingDuration }));
  } catch {
    // Private browsing and some installed apps use separate storage. Pasting still works.
  }
}

export function readPendingTableOrder(): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(pendingKey) ?? "null");
    return typeof saved?.path === "string" && typeof saved.expires === "number" && saved.expires > Date.now()
      ? parseTableOrderLink(saved.path) : null;
  } catch {
    return null;
  }
}

export function clearPendingTableOrder(path: string) {
  try {
    if (readPendingTableOrder() === path) localStorage.removeItem(pendingKey);
  } catch {
    // Storage is optional for transferring the QR.
  }
}
