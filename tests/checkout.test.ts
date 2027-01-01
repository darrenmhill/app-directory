import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, test } from "node:test";
import type Stripe from "stripe";

import { apps, appUrl } from "../src/lib/apps";
import { setTerms } from "../src/lib/apps/terms";
import { hashToken, makeLink } from "../src/lib/licensing/key-link";
import { issue } from "../src/lib/licensing";
import { checkoutParams, isSellable, startCheckout } from "../src/lib/payments/checkout";
import { prisma } from "../src/lib/prisma";
import { SlidingLimit } from "../src/lib/sliding-limit";
import { fakeStripe } from "./fake-stripe";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
const app = apps.inziteaudio, HOUR = 3600_000;
const terms = { pricePence: 999, trialDays: 7, licenceDays: 365, maxDevices: 2 };
const form = "application/x-www-form-urlencoded";

const secret = randomBytes(32).toString("base64");

beforeEach(async () => {
  process.env.KEY_LINK_SECRET = secret;
  await prisma.appTerms.deleteMany();
  await prisma.licence.deleteMany();
  await prisma.partner.deleteMany();
});
after(async () => {
  await prisma.appTerms.deleteMany();
  await prisma.$disconnect();
});

const post = (body: BodyInit = "consent=yes", headers: Record<string, string> = {}) =>
  new Request("https://apps.inzite.com/api/apps/inziteaudio/checkout", {
    method: "POST",
    headers: { "content-type": form, "x-real-ip": "192.0.2.1", ...headers },
    body,
    duplex: "half",
  } as RequestInit);
const limit = () => new SlidingLimit(10, HOUR);
const went = (response: Response) => [response.status, response.headers.get("location")];
const problem = (name: string) => [303, `${appUrl(app)}/buy?problem=${name}`];

test("Checkout is asked for a subscription at the price before VAT, with tax added", () => {
  const at = new Date("2027-01-01T10:00:00Z"), params = checkoutParams({ ...app, pricePence: 999 }, at, "abc");
  const metadata = { app: "inziteaudio", kind: "licence", consentAt: at.toISOString(), claim: "abc" };
  assert.equal(params.mode, "subscription");
  assert.deepEqual(params.line_items, [
    { quantity: 1, price_data: { currency: "gbp", unit_amount: 999, tax_behavior: "exclusive", recurring: { interval: "year", interval_count: 1 }, product_data: { name: "InziteAudio licence" } } },
  ]);
  assert.equal(params.automatic_tax?.enabled, true);
  // Inzite is the seller, whatever the Stripe account does by default.
  assert.equal(params.managed_payments?.enabled, false);
  assert.equal(params.billing_address_collection, "required");
  assert.deepEqual(params.metadata, metadata);
  assert.deepEqual(params.subscription_data?.metadata, metadata);
  assert.equal(params.success_url, `${appUrl(app)}/buy/thanks`);
  assert.equal(params.cancel_url, `${appUrl(app)}/buy`);
});

test("a buyer who agrees is sent to Checkout, at the terms as they are now", async () => {
  await setTerms(app.slug, { ...terms, pricePence: 1450, licenceDays: 30 });
  let asked: Stripe.Checkout.SessionCreateParams | undefined;
  const api = fakeStripe({ checkout: async (params) => ((asked = params), "https://checkout.stripe.com/c/pay/cs_test_1") });
  assert.deepEqual(went(await startCheckout(post(), app.slug, api, limit())), [303, "https://checkout.stripe.com/c/pay/cs_test_1"]);
  const price = asked!.line_items![0].price_data!;
  assert.deepEqual([price.unit_amount, price.recurring], [1450, { interval: "day", interval_count: 30 }]);
  assert.ok(Date.now() - Date.parse(String(asked!.metadata!.consentAt)) < 60_000);
});

test("the buyer's browser keeps a secret, and Stripe gets only its hash", async () => {
  await setTerms(app.slug, terms);
  const asked: Stripe.Checkout.SessionCreateParams[] = [];
  const api = fakeStripe({ checkout: async (params) => (asked.push(params), "https://checkout.stripe.com/c/pay/cs_test_1") });
  const buy = async (cookie?: string) => {
    const set = (await startCheckout(post(undefined, cookie ? { cookie } : {}), app.slug, api, limit())).headers.get("set-cookie")!;
    const [, token] = set.match(/^__Host-bought=([A-Za-z0-9_-]{43}); Max-Age=259200; Path=\/; HttpOnly; Secure; SameSite=Lax$/)!;
    assert.equal(asked.at(-1)!.subscription_data!.metadata!.claim, hashToken(token));
    assert.ok(!JSON.stringify(asked.at(-1)).includes(token));
    return token;
  };
  const first = await buy();
  // Two tabs, either of which may be the one that pays.
  assert.equal(await buy(`country=GB; __Host-bought=${first}`), first);
  // Once it has bought something, the next purchase gets its own.
  const { id, key } = await issue({ app: app.slug, email: "a@example.com" });
  await makeLink(id, "deliver", key!, new Date(), prisma, first);
  assert.notEqual(await buy(`__Host-bought=${first}`), first);
  assert.notEqual(await buy("__Host-bought=short"), "short");
});

test("a partner's code takes its discount off the first payment and sends the share along", async () => {
  await setTerms(app.slug, { ...terms, pricePence: 1499 });
  const data = { name: "Pod", sharePercent: 20 };
  const { id } = await prisma.partner.create({ data: { ...data, code: "PODCAST10", discountPercent: 10, pageToken: "a" } });
  await prisma.partner.create({ data: { ...data, code: "THANKS", discountPercent: 0, pageToken: "b" } });
  await prisma.partner.create({ data: { ...data, code: "OLD", discountPercent: 10, pageToken: "c", isActive: false } });
  await prisma.partner.create({ data: { ...data, app: "another", code: "ELSEWHERE", discountPercent: 10, pageToken: "d" } });
  const asked: Stripe.Checkout.SessionCreateParams[] = [];
  const api = fakeStripe({ checkout: async (params) => (asked.push(params), "https://checkout.stripe.com/c/pay/cs_test_1") });
  const buy = (code: string, consent = "yes") => startCheckout(post(new URLSearchParams({ consent, code }).toString()), app.slug, api, limit());

  assert.equal((await buy(" podcast10 ")).status, 303);
  // The full price, so that renewals are at it. 1499 less 10% is 1349, and a fifth of that is 270.
  assert.equal(asked[0].line_items![0].price_data!.unit_amount, 1499);
  assert.deepEqual(asked[0].discounts, [{ coupon: "first-payment-10" }]);
  const { partner, partnerShare } = asked[0].subscription_data!.metadata!;
  assert.deepEqual([partner, partnerShare], [id, "270"]);
  assert.equal(asked[0].cancel_url, `${appUrl(app)}/buy?code=PODCAST10`);

  await buy("THANKS");
  assert.deepEqual([asked[1].discounts, asked[1].subscription_data!.metadata!.partnerShare], [undefined, "300"]);
  await buy("");
  assert.equal(asked[2].subscription_data!.metadata!.partner, undefined);

  // Never the full price without a word.
  for (const wrong of ["OLD", "NOBODY", "ELSEWHERE", "x y"]) assert.deepEqual(went(await buy(wrong)), problem("code"), wrong);
  assert.deepEqual(went(await buy("podcast10", "no")), [303, `${appUrl(app)}/buy?problem=consent&code=PODCAST10`]);
  assert.equal(asked.length, 3);
});

test("without the box ticked nobody reaches Checkout", async () => {
  const api = fakeStripe();
  for (const body of ["", "consent=no"]) assert.deepEqual(went(await startCheckout(post(body), app.slug, api, limit())), problem("consent"));
  assert.deepEqual(api.calls, []);
});

test("what isn't on sale isn't found", async () => {
  const api = fakeStripe();
  assert.equal((await startCheckout(post(), "nothing", api, limit())).status, 404);
  for (const unsellable of [{ pricePence: null }, { licenceDays: 730 }]) {
    await setTerms(app.slug, { ...terms, ...unsellable });
    assert.equal((await startCheckout(post(), app.slug, api, limit())).status, 404);
  }
  assert.deepEqual(api.calls, []);
});

test("without the key link secret nothing is on sale, as no key could be sent", async () => {
  const api = fakeStripe();
  for (const value of [undefined, "", "short", randomBytes(16).toString("base64")]) {
    if (value === undefined) delete process.env.KEY_LINK_SECRET;
    else process.env.KEY_LINK_SECRET = value;
    assert.equal(isSellable({ ...app, pricePence: 999 }), false);
    assert.equal((await startCheckout(post(), app.slug, api, limit())).status, 404);
  }
  assert.deepEqual(api.calls, []);
});

test("without Stripe, or when it fails, the buyer is told", async (t) => {
  assert.deepEqual(went(await startCheckout(post(), app.slug, null, limit())), problem("unavailable"));
  const logged = t.mock.method(console, "error", () => {});
  const api = fakeStripe({ checkout: async () => Promise.reject(new Error("Stripe is down")) });
  assert.deepEqual(went(await startCheckout(post(), app.slug, api, limit())), problem("unavailable"));
  assert.equal(logged.mock.callCount(), 1);
});

test("one address can try ten times an hour", async () => {
  const api = fakeStripe(), shared = limit();
  for (let i = 0; i < 10; i++) assert.equal((await startCheckout(post(), app.slug, api, shared)).headers.get("location")?.startsWith("https://checkout."), true);
  assert.deepEqual(went(await startCheckout(post(), app.slug, api, shared)), problem("busy"));
  assert.equal(api.calls.length, 10);
  const other = await startCheckout(post(undefined, { "x-real-ip": "192.0.2.2" }), app.slug, api, shared);
  assert.equal(other.headers.get("location")?.startsWith("https://checkout."), true);
});

test("only a small form is read", async () => {
  const api = fakeStripe(), big = `consent=yes&x=${"a".repeat(2048)}`;
  const stream = new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode(big)), c.close()) });
  assert.equal((await startCheckout(post(big, { "content-length": String(big.length) }), app.slug, api, limit())).status, 413);
  assert.equal((await startCheckout(post(stream), app.slug, api, limit())).status, 413);
  assert.equal((await startCheckout(post('{"consent":"yes"}', { "content-type": "application/json" }), app.slug, api, limit())).status, 415);
  assert.deepEqual(api.calls, []);
});
