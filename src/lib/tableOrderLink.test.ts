import { expect, it } from "vitest";
import { androidTableOrderIntent, parseTableOrderLink } from "./tableOrderLink";

const path = "/loja/11111111-1111-4111-8111-111111111111?mesa=22222222-2222-4222-8222-222222222222";

it("keeps the same table QR in the Android app and browser fallback", () => {
  const intent = androidTableOrderIntent(path);
  const destination = new URL(`${path}&abrir=app`, window.location.origin);
  const [target, extras] = intent?.split("#Intent;") ?? [];
  expect(target).toBe(`intent://${destination.host}${destination.pathname}${destination.search}`);
  const fallback = extras?.split(";").find((value) => value.startsWith("S.browser_fallback_url="));
  expect(decodeURIComponent(fallback?.slice("S.browser_fallback_url=".length) ?? "")).toBe(destination.href);
  expect(parseTableOrderLink(destination.href)).toBe(path);
});

it("only generates Android intents for valid links to the restaurant menu", () => {
  expect(androidTableOrderIntent("https://example.invalid" + path)).toBeNull();
  expect(androidTableOrderIntent("/loja/11111111-1111-4111-8111-111111111111?mesa=wrong")).toBeNull();
});
