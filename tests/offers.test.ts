import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, mock, test } from "node:test";
import { NextRequest } from "next/server";
import type Stripe from "stripe";

import { GET, PATCH, POST } from "../src/app/api/admin/offers/route";
import { POST as addPartner } from "../src/app/api/admin/partners/route";
import { appUrl, apps } from "../src/lib/apps";
import { startCheckout } from "../src/lib/payments/checkout";
import { tryCode } from "../src/lib/payments/codes";
import { findOffer, offerCheckout } from "../src/lib/payments/offers";
import { FIRST_PAYMENTS } from "../src/lib/payments/partner-terms";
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
const add = async (extra: object = {}) => (await call(POST, "POST", { app: app.slug, note: " A friend ", ...extra }))[1] as { id: string; code: string };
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
const mails: string[] = [];
const pay = async (offer: string | null, kind: "new" | "renewal" = "new", id = "in_1", place: string | null = null) => {
  const api = fakeStripe({
      subscription: async () => ({ id: "sub_1", customerId: "cus_1", app: app.slug, claim: null, partner: null, offer, place, email: "friend@example.com", renewal: "active", periodEnd: new Date("2028-01-01"), pricePence: 999, periodDays: 365 }),
      invoice: async () => ({ id, subscriptionId: "sub_1", paymentIntentId: null, chargeId: null, email: "friend@example.com", amountPence: 100, taxPence: 17, country: "GB", currency: "gbp", kind, periodEnd: new Date("2028-01-01"), refundedPence: 0 }),
  });
  mails.length = 0;
  await handleEvent({ type: "invoice.paid", data: { object: { id, parent: { subscription_details: { subscription: "sub_1", metadata: { app: app.slug, kind: "licence" } } } } } } as unknown as Stripe.Event, api, async (_, mail) => void mails.push(JSON.stringify(mail)));
  return api.calls;
};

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
  const item = asked.line_items![0].price_data!;
  assert.deepEqual([item.unit_amount, asked.discounts], [2500, [{ coupon: "first-payment-minus-2417" }]]);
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
  const [offer] = (await call(GET as never, "GET"))[1] as { uses: { email: string }[]; note: string }[];
  assert.deepEqual([offer.note, offer.uses.map((u) => u.email)], ["A friend", ["friend@example.com"]]);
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

test("each price to choose comes out exactly with UK VAT", () => {
  for (const { pounds, pence } of FIRST_PAYMENTS) assert.equal(pence + Math.round(pence * 0.2), pounds * 100);
});

test("a free one that ends asks for no card, and is never billed", async () => {
  const { id, code } = await add({ pounds: 0, renews: false }), { asked } = await buy(code);
  assert.deepEqual([asked.discounts, asked.payment_method_collection], [[{ coupon: "first-payment-100" }], "if_required"]);
  assert.ok((await pay(id)).includes("stopRenewal"));
  assert.equal((await prisma.licence.findFirstOrThrow()).renewal, "cancelling");
  assert.doesNotMatch(mails[0], /renews on/);
});

test("one that renews takes a card even when free, and goes on", async () => {
  const { id, code } = await add({ pounds: 0 }), { asked } = await buy(code);
  assert.equal(asked.payment_method_collection, undefined);
  assert.ok(!(await pay(id)).includes("stopRenewal"));
  assert.match(mails[0], /renews on/);
});

test("no more than the most buyers can pay, or have a checkout open", async () => {
  const { id, code } = await add({ code: "new-year", maxUses: 2 });
  assert.equal(code, "NEW-YEAR");
  const places: string[] = [];
  for (const invoice of ["in_1", "in_2"]) {
    await buy(code);
    const { asked } = await buy(code), place = (asked.subscription_data!.metadata as Record<string, string>).place;
    assert.ok([...sessions.values()].filter((s) => s === "open").length <= 2);
    places.push(place);
    const { checkoutId } = await prisma.offerPlace.findUniqueOrThrow({ where: { id: place } });
    sessions.set(checkoutId, "complete");
    await pay(id, "new", invoice, place);
  }
  assert.equal(await prisma.offerPlace.count({ where: { id: { in: places }, isPaid: true } }), 2);
  assert.equal((await buy(code)).to, `${appUrl(app)}/buy?problem=code`);
  assert.equal([...sessions.values()].filter((s) => s === "open").length, 0);
});

test("a checkout opened before places existed is still the only one", async () => {
  const { id, code } = await add();
  sessions.set("cs_old", "open");
  await prisma.offer.update({ where: { id }, data: { checkoutId: "cs_old" } });
  await buy(code);
  assert.equal(sessions.get("cs_old"), "expired");
  sessions.set("cs_2", "complete");
  await buy(code);
  assert.equal(sessions.size, 2);
});

test("it ends with its last day in London, and its checkouts close within an hour", async () => {
  const { id, code } = await add({ lastDay: "2099-01-31" }), now = Date.now(), { asked } = await buy(code);
  assert.ok(asked.expires_at! > now / 1000 + 1800 && asked.expires_at! <= now / 1000 + 3660);
  assert.ok(await findOffer(code, app.slug, new Date("2099-01-31T23:59:00Z")));
  assert.equal(await findOffer(code, app.slug, new Date("2099-02-01T00:01:00Z")), null);
  assert.equal((await call(PATCH, "PATCH", { id, lastDay: "2020-01-01", maxUses: 5 }))[0], 200);
  assert.equal((await buy(code)).to, `${appUrl(app)}/buy?problem=code`);
  await call(PATCH, "PATCH", { id, lastDay: null });
  assert.equal((await findOffer(code, app.slug))?.maxUses, 5);
});

test("what can't be an offer is refused, and a code can't be a partner's too", async () => {
  for (const bad of [{ pounds: 3 }, { maxUses: 0 }, { maxUses: 1001 }, { lastDay: "soon" }, { lastDay: "2027-02-31" }, { code: "a b" }]) assert.equal((await call(POST, "POST", { app: app.slug, note: "x", ...bad }))[0], 400, JSON.stringify(bad));
  await prisma.partner.deleteMany();
  await prisma.partner.create({ data: { name: "Pod", code: "POD", discountPercent: 10, sharePercent: 20, pageToken: "offers" } });
  await add({ code: "SPRING" });
  for (const code of ["pod", "spring"]) assert.equal((await call(POST, "POST", { app: app.slug, note: "x", code }))[0], 409, code);
  const partner = { app: app.slug, name: "P", code: "spring", discountPercent: 10, sharePercent: 20 };
  assert.equal((await addPartner(new NextRequest("https://apps.inzite.com/x", { method: "POST", body: JSON.stringify(partner) }))).status, 409);
  await prisma.partner.deleteMany();
});

test("many waiting for one offer leave the database to everyone else", async () => {
  const { id } = await prisma.offer.create({ data: { app: "inziteaudio", note: "x", code: "QUEUE", firstPence: 100, maxUses: 50, lastDay: null, renews: true } });
  let go = () => {};
  const stripe = new Promise<void>((done) => (go = done)), slow = fakeStripe({ checkoutForOne: async () => (await stripe, { id: `cs_${Math.random()}`, url: "https://x.example" }) });
  const buyers = Array.from({ length: 40 }, () => offerCheckout(id, () => ({}), slow));
  await new Promise((done) => setTimeout(done, 100));
  const other = await Promise.race([prisma.offer.count(), new Promise((done) => setTimeout(done, 2000, "waited"))]);
  go();
  assert.equal(other, 1);
  assert.equal((await Promise.all(buyers)).filter(Boolean).length, 40);
});

test("codes can't be guessed without end, and right ones don't count", () => {
  const tries = new SlidingLimit(3, 1000);
  return (async () => {
    const { code } = await add();
    for (let i = 0; i < 5; i++) assert.ok(await tryCode(code, app, "a", tries));
    for (let i = 0; i < 3; i++) assert.equal(await tryCode(`WRONG${i}`, app, "a", tries), null);
    assert.equal(await tryCode(code, app, "a", tries), "busy");
    assert.ok(await tryCode(code, app, "b", tries));
  })();
});
