import assert from "node:assert/strict";
import { after, beforeEach, mock, test } from "node:test";
import { NextRequest } from "next/server";

import { GET } from "../src/app/api/admin/licences/route";
import { PATCH } from "../src/app/api/admin/licences/[id]/route";
import { issue } from "../src/lib/licensing";
import { actOnSubscription } from "../src/lib/payments/admin";
import { prisma } from "../src/lib/prisma";
import { createSessionToken } from "../src/lib/session-token";
import { fakeStripe } from "./fake-stripe";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");

process.env.COOKIE_SECRET = "test-secret";
delete process.env.STRIPE_SECRET_KEY;
delete process.env.STRIPE_WEBHOOK_SECRET;

// There is no request here, so the cookie that verifyAdmin reads is made by hand
let cookie: string | undefined;
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "cookies", async () => ({ get: () => (cookie ? { value: cookie } : undefined) }));
const signIn = () => (cookie = createSessionToken("test-secret", 60_000));

beforeEach(async () => {
  cookie = undefined;
  await prisma.payment.deleteMany();
  await prisma.licence.deleteMany();
});
after(() => prisma.$disconnect());

const manual = async () => (await issue({ app: "inziteaudio", email: "a@example.com" })).id;
const subscribed = async () =>
  prisma.licence.update({
    where: { id: await manual() },
    data: { stripeSubscriptionId: "sub_1", renewal: "active", renewsAt: new Date("2028-01-01T00:00:00Z") },
  });
const stored = (id: string) => prisma.licence.findUniqueOrThrow({ where: { id } });

const patch = (id: string, body: unknown) =>
  PATCH(new NextRequest(`https://apps.inzite.com/api/admin/licences/${id}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const answer = async (response: Response) => [response.status, await response.json()];
const actions = ["stop-renewal", "cancel-now"] as const;
const noMail = async () => assert.fail("no email is sent");

test("turning off renewal asks Stripe and leaves the licence for the webhook", async () => {
  const licence = await subscribed();
  const stopped: string[] = [];
  const api = fakeStripe({ stopRenewal: async (id) => void stopped.push(id) });
  assert.deepEqual(await answer(await actOnSubscription(licence.id, "stop-renewal", api, noMail)), [200, { ok: true }]);
  assert.deepEqual(api.calls, ["stopRenewal"]);
  assert.deepEqual(stopped, ["sub_1"]);
  assert.deepEqual(await stored(licence.id), licence);
});

test("cancel now ends the subscription and revokes the licence", async () => {
  const licence = await subscribed();
  const cancelled: string[] = [];
  const api = fakeStripe({ cancelNow: async (id) => void cancelled.push(id) });
  assert.deepEqual(await answer(await actOnSubscription(licence.id, "cancel-now", api, async () => {})), [200, { ok: true }]);
  assert.deepEqual(api.calls, ["cancelNow"]);
  assert.deepEqual(cancelled, ["sub_1"]);
  const now = await stored(licence.id);
  assert.deepEqual([now.isRevoked, now.renewal], [true, "ended"]);
});

test("a failure in Stripe says why and changes nothing", async (t) => {
  t.mock.method(console, "error", () => {});
  const licence = await subscribed();
  const fail = async () => { throw new Error("Stripe is down."); };
  const api = fakeStripe({ stopRenewal: fail, cancelNow: fail });
  for (const action of actions) {
    assert.deepEqual(await answer(await actOnSubscription(licence.id, action, api, noMail)), [502, { error: "Stripe did not make the change: Stripe is down." }], action);
  }
  assert.deepEqual(await stored(licence.id), licence);
});

test("a licence made by hand has no subscription to act on", async () => {
  const id = await manual();
  const before = await stored(id);
  const api = fakeStripe();
  for (const action of actions) {
    assert.deepEqual(await answer(await actOnSubscription(id, action, api, noMail)), [409, { error: "This licence has no Stripe subscription." }], action);
  }
  assert.deepEqual(api.calls, []);
  assert.deepEqual(await stored(id), before);
});

test("the route takes both actions, for the admin only", async () => {
  const hand = await manual();
  const bought = await subscribed();
  for (const action of actions) assert.equal((await patch(bought.id, { action })).status, 401, action);
  signIn();
  for (const action of actions) {
    assert.equal((await patch("none", { action })).status, 404, action);
    assert.equal((await patch(hand, { action })).status, 409, action);
    // Stripe is not set up here
    assert.equal((await patch(bought.id, { action })).status, 503, action);
  }
  assert.deepEqual(await stored(bought.id), bought);
});

test("a revoked licence gets no new key", async () => {
  const id = await manual();
  const before = await prisma.licence.update({ where: { id }, data: { isRevoked: true } });
  signIn();
  assert.deepEqual(await answer(await patch(id, { action: "new-key" })), [409, { error: "This licence is revoked. Restore it first, then make a new key." }]);
  assert.deepEqual(await stored(id), before);
  assert.deepEqual([await prisma.keyLink.count(), await prisma.licenceNotice.count()], [0, 0]);
});

test("the list carries what the renewal column shows", async () => {
  const licence = await subscribed();
  signIn();
  const [row] = await (await GET(new NextRequest("https://apps.inzite.com/api/admin/licences"))).json();
  assert.deepEqual(
    [row.stripeSubscriptionId, row.renewal, row.renewsAt, row.expiresAt],
    ["sub_1", "active", "2028-01-01T00:00:00.000Z", licence.expiresAt.toISOString()],
  );
});
