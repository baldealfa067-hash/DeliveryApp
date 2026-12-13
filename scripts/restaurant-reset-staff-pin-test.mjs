import assert from "node:assert/strict";

const base = "https://fixture.invalid";
const owner = "00000000-0000-4000-8000-000000000201";
const member = "00000000-0000-4000-8000-000000000202";
const business = "00000000-0000-4000-8000-000000000203";
const email = "r5550199@deliveryapp.gw";
let handler;
let scenario = {};
let adminWrites = 0;
let logs = [];
let submitted;
globalThis.Deno = { env: { get: (k) => k === "SUPABASE_URL" ? base : "fixture-key" }, serve: (callback) => { handler = callback; } };
const saveLog = console.info;
console.info = (message) => logs.push(message);

globalThis.fetch = async (target, options) => {
  const url = new URL(target);
  assert.equal(url.origin, base);
  if (url.pathname === "/auth/v1/user")
    return scenario.invalidSession ? Response.json({}, { status: 401 }) : Response.json({ id: owner });
  if (url.pathname.endsWith("/is_business_owner")) return Response.json(!scenario.notOwner);
  if (url.pathname.endsWith("/list_restaurant_team")) {
    assert.equal(url.searchParams.get("user_id"), `eq.${member}`);
    return Response.json(scenario.otherRestaurant ? [] : [{
      user_id: member, email: scenario.emailLogin ? "team@example.invalid" : email,
      permissions: scenario.removed ? [] : ["orders"],
    }]);
  }
  assert.equal(url.pathname, `/auth/v1/admin/users/${member}`);
  if (options?.method === "PUT") {
    adminWrites++;
    submitted = JSON.parse(options.body);
    return scenario.providerError ? Response.json({}, { status: 500 }) : Response.json({ id: member });
  }
  return Response.json({ id: member, email: scenario.accountMismatch ? "unrelated@example.invalid" : email });
};

await import("../supabase/functions/restaurant-reset-staff-pin/index.ts");

const jwt = (state) => {
  const payload = Buffer.from(JSON.stringify({
    sub: owner, aal: state.noMfa ? "aal1" : "aal2",
    amr: [
      { method: "password", timestamp: Math.floor(Date.now() / 1000) - (state.oldPassword ? 900 : 20) },
      ...(state.noMfa ? [] : [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) - (state.oldMfa ? 900 : 10) }]),
    ],
  })).toString("base64url");
  return `fixture.${payload}.signature`;
};
const run = async (state = {}) => {
  scenario = state; adminWrites = 0; logs = []; submitted = undefined;
  const response = await handler(new Request(`${base}/handler`, {
    method: "POST",
    body: JSON.stringify({ businessId: business, memberId: member }),
    headers: state.visitor ? {} : { Authorization: `Bearer ${jwt(state)}` },
  }));
  return { status: response.status, body: await response.json(), response };
};

for (const [state, status] of [
  [{ visitor: true }, 401], [{ invalidSession: true }, 401], [{ notOwner: true }, 403],
  [{ noMfa: true }, 403], [{ oldMfa: true }, 403], [{ oldPassword: true }, 403], [{ otherRestaurant: true }, 403],
  [{ removed: true }, 403], [{ emailLogin: true }, 409], [{ accountMismatch: true }, 403],
]) {
  const result = await run(state);
  assert.equal(result.status, status);
  assert.equal(adminWrites, 0);
  assert.equal(result.body.pin, undefined);
}

assert.equal((await run({ providerError: true })).status, 502);
assert.equal(logs.length, 0);
const result = await run();
assert.equal(result.status, 200);
assert.equal(adminWrites, 1);
assert.match(result.body.pin, /^\d{6}$/);
assert.equal(result.response.headers.get("cache-control"), "no-store");
assert.equal(submitted.password.endsWith(result.body.pin), true);
assert.equal(logs.length, 1);
assert.equal(Object.hasOwn(JSON.parse(logs[0]), "pin"), false);
console.info = saveLog;
console.log("12 isolated cases passed; only the verified owner can recover an active team PIN");
