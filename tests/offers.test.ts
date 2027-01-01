import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, mock, test } from "node:test";
import { NextRequest } from "next/server";
import type Stripe from "stripe";

import { GET, PATCH, POST } from "../src/app/api/admin/offers/route";
import { appUrl, apps } from "../src/lib/apps";
import { startCheckout } from "../src/lib/payments/checkout";
import { findOffer, firstPence } from "../src/lib/payments/offers";
import { subscriptionFacts } from "../src/lib/payments/stripe";
import { handleEvent } from "../src/lib/payments/webhook";
import { prisma } from "../src/lib/prisma";
import { createSessionToken } from "../src/lib/session-token";
import { SlidingLimit } from "../src/lib/sliding-limit";
import { fakeStripe } from "./fake-stripe";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.COOKIE_SECRET = "test-secret";
process.env.KEY_LINK_SECRET = randomBytes(32).toString("base64");
process.env.LICENCE_PRIVATE_KEY ??= randomBytes(32).toString("base64");

let cookie: string | undefined;
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "cookies", async () => ({ get: () => (cookie ? { value: cookie } : undefined) }));

const app = apps.inziteaudio;
const empty = async () => void (await prisma.payment.deleteMany(), await prisma.offer.deleteMany(), await prisma.licence.deleteMany(), await prisma.appTerms.deleteMany());
beforeEach(async () => {
  cookie = createSessionToken("test-secret", 60_000);
  sessions.clear();
  await empty();
  await prisma.appTerms.create({ data: { app: app.slug, pricePence: 2500, trialDays: 7, licenceDays: 365, maxDevices: 2 } });
});
after(async () => {
  await empty();
  await prisma.$disconnect();
});

const call = async (handler: (request: NextRequest) => Promise<Response>, method: string, body?: object) => {
  const response = await handler(new NextRequest("https://apps.inzite.com/api/admin/offers", { method, body: body && JSON.stringify(body) }));
  return [response.status, await response.json()] as const;
};
const add = async () => (await call(POST, "POST", { app: app.slug, note: " A friend " }))[1] as { id: string; code: string };
/** Stripe's Checkouts, by ID. */
const sessions = new Map<string, "open" | "complete" | "expired">();
const buy = async (code: string) => {
  const asked: Stripe.Checkout.SessionCreateParams[] = [];
  const api = fakeStripe({
    checkoutForOne: async (params) => {
      const id = `cs_${sessions.size + 1}`;
      asked.push(params);
      sessions.set(id, "open");
      return { id, url: `https://checkout.stripe.com/c/${id}` };
    },
    endCheckout: async (id) => {
      if (sessions.get(id) === "complete") return false;
      sessions.set(id, "expired");
      return true;
    },
  });
  const body = new URLSearchParams({ consent: "yes", code });
  const response = await startCheckout(new Request("https://apps.inzite.com/x", { method: "POST", body }), app.slug, api, new SlidingLimit(10, 60_000));
  return { to: response.headers.get("location"), asked: asked[0] };
};
const pay = (offer: string | null, kind: "new" | "renewal" = "new", id = "in_1") =>
  handleEvent(
    { type: "invoice.paid", data: { object: { id, parent: { subscription_details: { subscription: "sub_1", metadata: { app: app.slug, kind: "licence" } } } } } } as unknown as Stripe.Event,
    fakeStripe({
      subscription: async () => ({ id: "sub_1", customerId: "cus_1", app: app.slug, claim: null, partner: null, offer, email: "friend@example.com", renewal: "active", periodEnd: new Date("2028-01-01") }),
      invoice: async () => ({ id, subscriptionId: "sub_1", paymentIntentId: null, chargeId: null, email: "friend@example.com", amountPence: 100, taxPence: 17, country: "GB", currency: "gbp", kind, periodEnd: new Date("2028-01-01"), refundedPence: 0 }),
    }),
    async () => {},
  );

test("only the admin sees or makes offers", async () => {
  cookie = undefined;
  assert.deepEqual([(await GET()).status, (await call(POST, "POST", { app: app.slug, note: "x" }))[0], (await call(PATCH, "PATCH", { id: "x", isActive: false }))[0]], [401, 401, 401]);
});

test("an offer gets a code that can't be guessed, for its own app", async () => {
  const one = await add(), two = await add();
  assert.match(one.code, /^ONE-[A-Z2-9]{8}$/);
  assert.notEqual(one.code, two.code);
  assert.equal((await findOffer(` ${one.code.toLowerCase()} `, app.slug))?.note, "A friend");
  assert.equal(await findOffer(one.code, "another"), null);
  for (const bad of [{ app: "pecc", note: "x" }, { app: "nothing", note: "x" }, { app: app.slug, note: " " }, {}]) assert.equal((await call(POST, "POST", bad))[0], 400, JSON.stringify(bad));
});

test("£1 with UK VAT the first time, then the full price, and no partner", async () => {
  const { id, code } = await add(), { to, asked } = await buy(code);
  assert.equal(to, "https://checkout.stripe.com/c/cs_1");
  assert.equal(firstPence + Math.round(firstPence * 0.2), 100);
  const item = asked.line_items![0].price_data!;
  assert.deepEqual([item.unit_amount, asked.discounts], [2500, [{ coupon: `first-payment-minus-${2500 - firstPence}` }]]);
  assert.equal(asked.cancel_url, `${appUrl(app)}/buy?code=${code}`);
  const marks = asked.subscription_data!.metadata as Record<string, string>;
  assert.deepEqual([marks.offer, marks.partner, marks.partnerShare], [id, undefined, undefined]);
});

test("the offer is read back from the subscription", () => {
  const facts = subscriptionFacts({ id: "s", status: "active", customer: "c", metadata: { offer: "o1" }, items: { data: [{ current_period_end: 1 }] } } as unknown as Stripe.Subscription);
  assert.deepEqual([facts.offer, facts.partner], ["o1", null]);
});

test("once paid for it has ended; a renewal isn't the offer's", async () => {
  const { id, code } = await add();
  await pay(id);
  await pay(id, "renewal", "in_2");
  const kept = await prisma.payment.findMany({ orderBy: { stripeInvoiceId: "asc" } });
  assert.deepEqual(kept.map((p) => p.offerId), [id, null]);
  assert.equal(await findOffer(code, app.slug), null);
  assert.equal((await buy(code)).to, `${appUrl(app)}/buy?problem=code`);
  const [offer] = (await call(GET as never, "GET"))[1] as { usedBy: { email: string } | null; note: string }[];
  assert.deepEqual([offer.note, offer.usedBy?.email], ["A friend", "friend@example.com"]);
});

test("only the last checkout opened can be paid", async () => {
  const { code } = await add();
  await buy(code);
  assert.equal((await buy(code)).to, "https://checkout.stripe.com/c/cs_2");
  assert.deepEqual([...sessions.values()], ["expired", "open"]);
});

test("two at the same moment get one open checkout between them", async () => {
  const { code } = await add();
  await Promise.all([buy(code), buy(code), buy(code)]);
  assert.equal([...sessions.values()].filter((s) => s === "open").length, 1);
});

test("once paid at Stripe no other checkout opens, even before we are told", async () => {
  const { code } = await add();
  await buy(code);
  sessions.set("cs_1", "complete");
  assert.equal((await buy(code)).to, `${appUrl(app)}/buy?problem=code`);
  assert.equal(sessions.size, 1);
});

test("a payment for an offer that isn't known is still recorded", async () => {
  await pay("gone");
  assert.equal((await prisma.payment.findFirstOrThrow()).offerId, null);
});

test("it can be switched off and on", async () => {
  const { id, code } = await add();
  assert.equal((await call(PATCH, "PATCH", { id, isActive: false }))[0], 200);
  assert.equal(await findOffer(code, app.slug), null);
  await call(PATCH, "PATCH", { id, isActive: true });
  assert.ok(await findOffer(code, app.slug));
  assert.equal((await call(PATCH, "PATCH", { id: "gone", isActive: true }))[0], 404);
});

test("an offer never costs more than the price", async () => {
  await prisma.appTerms.updateMany({ data: { pricePence: 50 } });
  const { code } = await add(), { asked } = await buy(code);
  assert.deepEqual([asked.line_items![0].price_data!.unit_amount, asked.discounts], [50, undefined]);
});
