import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, mock, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { NextRequest } from "next/server";
import { PUT as saveTerms } from "../src/app/api/admin/apps/route";
import { GET as listLicences } from "../src/app/api/admin/licences/route";
import TermsPage from "../src/app/apps/inziteaudio/terms/page";
import { apps, type RenewalPrice } from "../src/lib/apps";
import { setTerms, withTerms } from "../src/lib/apps/terms";
import { issue } from "../src/lib/licensing";
import { effectOf, nextPrice, renewalPromise, reviewRenewals } from "../src/lib/payments/renewal-price";
import type { StripeApi } from "../src/lib/payments/stripe";
import { prisma } from "../src/lib/prisma";
import { startSession } from "../src/lib/auth";
import { fakeStripe } from "./fake-stripe";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.LICENCE_PRIVATE_KEY ??= randomBytes(32).toString("base64");
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "headers", async () => new Headers({ host: "audio.inzite.com" }));

process.env.COOKIE_SECRET = "test-secret";
const jar = new Map<string, string>();
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "cookies", async () => ({ get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined), set: (name: string, value: string) => void jar.set(name, value), delete: (name: string) => void jar.delete(name) }));
mock.method(console, "error", () => {});

const DAY = 86400_000, renewsAt = new Date("2028-01-02T10:00:00Z"), before = (days: number) => new Date(renewsAt.getTime() - days * DAY);
const app = apps.inziteaudio, terms = { trialDays: 7, licenceDays: 365, maxDevices: 2 };
const set = (renewalPrice: RenewalPrice, pricePence: number | null) => setTerms(app.slug, { ...terms, renewalPrice, pricePence });

beforeEach(async () => {
  await prisma.appTerms.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.licence.deleteMany();
});
after(() => prisma.$disconnect());

/** A licence bought at £25, and a Stripe that remembers what it renews at. */
async function bought(data: object = {}, stripe: Partial<StripeApi> = {}) {
  const { id } = await issue({ app: app.slug, email: "a@example.com", reference: "sub_1" });
  await prisma.licence.update({ where: { id }, data: { stripeSubscriptionId: "sub_1", renewal: "active", renewsAt, boughtPence: 2500, renewalPence: 2500, renewalDays: 365, ...data } });
  await prisma.payment.create({ data: { app: app.slug, licenceId: id, stripeInvoiceId: "in_1", email: "a@example.com", amountPence: 3000, taxPence: 500, country: "GB", currency: "gbp", kind: "new" } });
  const state = { pence: 2500, periodEnd: renewsAt, renewal: "active" as const }, mails: { to: string; subject: string; text: string }[] = [];
  const base = fakeStripe(), api = fakeStripe({
    subscription: async (sub) => ({ ...(await base.subscription(sub)), ...state, pricePence: state.pence, periodDays: 365 }),
    setRenewalPrice: async (_, pence) => void (state.pence = pence),
    tax: async (pence) => ({ taxPence: pence / 5, ratePercent: 20 }),
    ...stripe,
  });
  const send = async (to: string, mail: { subject: string; text: string }) => void mails.push({ to, ...mail });
  return { id, state, mails, api, send, licence: () => prisma.licence.findUniqueOrThrow({ where: { id } }) };
}

test("until it is set otherwise, a licence renews at the price it was bought at", async () => {
  assert.equal((await withTerms(app)).renewalPrice, "bought");
  const b = await bought();
  for (const price of [3000, 2000]) {
    await set("bought", price);
    await reviewRenewals(b.api, b.send, before(40));
    assert.equal(b.state.pence, 2500);
    await prisma.licence.updateMany({ data: { priceCheckedAt: null } });
  }
  assert.equal(b.mails.length, 0);
});

test("saving the other terms leaves the renewal price as it is", async () => {
  await set("lower", 2500);
  await setTerms(app.slug, { ...terms, pricePence: 2600 });
  assert.equal((await withTerms(app)).renewalPrice, "lower");
});

test("a higher current price is charged only after an email at least 30 days before", async () => {
  const b = await bought();
  await set("current", 3000);
  await reviewRenewals(b.api, b.send, before(60));
  assert.deepEqual([b.state.pence, b.mails.length], [2500, 0], "too early");
  await reviewRenewals(b.api, b.send, before(44));
  assert.equal(b.state.pence, 3000);
  assert.equal(b.mails.length, 1);
  assert.equal(b.mails[0].to, "a@example.com");
  for (const words of ["£36", "£30", "including VAT", "2 January 2028", "turn renewal off"]) assert.ok(b.mails[0].text.includes(words), words);
  assert.equal((await b.licence()).renewalPence, 3000);
  await reviewRenewals(b.api, b.send, before(42));
  assert.equal(b.mails.length, 1, "told once");
});

test("without the email in time the old price stays, and the admin can see why", async () => {
  const b = await bought();
  await set("current", 3000);
  const broken = async () => { throw new Error("mail is down"); };
  await reviewRenewals(b.api, broken, before(40));
  assert.equal(b.state.pence, 2500);
  assert.match((await b.licence()).priceError, /mail is down/);
  await reviewRenewals(b.api, b.send, before(29));
  assert.deepEqual([b.state.pence, b.mails.length], [2500, 0]);
});

test("no more is charged than the email said", async () => {
  const b = await bought();
  await set("current", 3000);
  await reviewRenewals(b.api, b.send, before(40));
  await set("current", 3500);
  await reviewRenewals(b.api, b.send, before(20));
  assert.deepEqual([b.state.pence, b.mails.length], [3000, 1]);
  await set("current", 2800);
  await reviewRenewals(b.api, b.send, before(10));
  assert.equal(b.state.pence, 2800);
});

test("an email about one renewal doesn’t count for the next", async () => {
  const b = await bought({ priceNoticePence: 3000, priceNoticeFor: new Date("2027-01-02T10:00:00Z") });
  await set("current", 3000);
  await reviewRenewals(b.api, b.send, before(20));
  assert.equal(b.state.pence, 2500);
});

test("when Stripe refuses after the email, it is tried again without a second email", async () => {
  let isDown = true;
  const b = await bought({}, { setRenewalPrice: async (_, pence) => { if (isDown) throw new Error("no permission"); b.state.pence = pence; } });
  await set("current", 3000);
  await reviewRenewals(b.api, b.send, before(40));
  assert.match((await b.licence()).priceError, /no permission/);
  isDown = false;
  await reviewRenewals(b.api, b.send, before(20));
  assert.deepEqual([b.state.pence, b.mails.length, (await b.licence()).priceError], [3000, 1, ""]);
});

test("a lower price needs no email, with the current price and with whichever is lower", async () => {
  for (const choice of ["current", "lower"] as const) {
    await prisma.licence.deleteMany();
    await prisma.payment.deleteMany();
    const b = await bought();
    await set(choice, 2000);
    await reviewRenewals(b.api, b.send, before(3));
    assert.deepEqual([b.state.pence, b.mails.length], [2000, 0], choice);
  }
});

test("whichever is lower never goes up again", async () => {
  const b = await bought();
  await set("lower", 3000);
  await reviewRenewals(b.api, b.send, before(40));
  assert.deepEqual([b.state.pence, b.mails.length], [2500, 0]);
});

test("back to the price they bought at, a rise that was announced is taken back", async () => {
  const b = await bought();
  await set("current", 3000);
  await reviewRenewals(b.api, b.send, before(40));
  await set("bought", 3000);
  await reviewRenewals(b.api, b.send, before(30));
  assert.equal(b.state.pence, 2500);
});

test("nothing changes for a cancelled licence, another length, a free one or an app without a price", async () => {
  await set("current", 3000);
  const cancelled = await bought({}, { subscription: async (id) => ({ ...(await fakeStripe().subscription(id)), renewal: "cancelling", pricePence: 2500, periodDays: 365, periodEnd: renewsAt }) });
  await reviewRenewals(cancelled.api, cancelled.send, before(40));
  assert.ok(!cancelled.api.calls.includes("setRenewalPrice"));
  const now = before(40), l = { renewal: "active", renewsAt, boughtPence: 2500, renewalPence: 2500, renewalDays: 365, priceNoticePence: null, priceNoticeFor: null };
  const at = (pricePence: number | null, more = {}) => nextPrice({ ...l, ...more }, { ...terms, renewalPrice: "current", pricePence }, now);
  assert.deepEqual(at(3000), { pence: 3000, needsEmail: true });
  assert.deepEqual(at(3000, { renewalDays: 30 }), { pence: 2500, needsEmail: false });
  assert.deepEqual(at(3000, { renewalPence: 0, boughtPence: 0 }), { pence: 0, needsEmail: false });
  assert.deepEqual(at(0), { pence: 2500, needsEmail: false });
  assert.deepEqual(at(null), { pence: 2500, needsEmail: false });
  assert.equal(at(3000, { renewalPence: null }), null);
});

test("an older licence learns its price from Stripe, long before it renews", async () => {
  const b = await bought({ boughtPence: null, renewalPence: null, renewalDays: null });
  await reviewRenewals(b.api, b.send, before(300));
  const { boughtPence, renewalPence, renewalDays } = await b.licence();
  assert.deepEqual([boughtPence, renewalPence, renewalDays], [2500, 2500, 365]);
});

test("each licence is looked at once an hour, also by two servers at once", async () => {
  const b = await bought();
  await set("current", 3000);
  await Promise.all([reviewRenewals(b.api, b.send, before(40)), reviewRenewals(b.api, b.send, before(40))]);
  assert.equal(b.mails.length, 1);
  assert.equal(b.api.calls.filter((c) => c === "subscription").length, 1);
});

test("before saving, the admin is told how many licences would change", async () => {
  await bought();
  const effect = (renewalPrice: RenewalPrice, pricePence: number) => effectOf(app.slug, { ...terms, renewalPrice, pricePence });
  assert.deepEqual(await effect("current", 3000), { up: 1, down: 0 });
  assert.deepEqual(await effect("current", 2000), { up: 0, down: 1 });
  assert.deepEqual(await effect("lower", 3000), { up: 0, down: 0 });
  assert.deepEqual(await effect("bought", 2000), { up: 0, down: 0 });
});

test("the buy page and the terms say what applies, and that a renewal can cost something else", async () => {
  const said: string[] = [];
  for (const choice of ["bought", "current", "lower"] as const) {
    await set(choice, 2500);
    const text = renderToStaticMarkup(await TermsPage()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    for (const words of ["The price can change when your licence renews", "at least 30 days before", "stays at the old price", "turn renewal off", renewalPromise(choice).terms]) assert.ok(text.includes(words), `${choice}: ${words}`);
    said.push(renewalPromise(choice).terms);
  }
  assert.equal(new Set(said).size, 3);
  assert.ok(renewalPromise("bought").buy.includes("this price"));
  assert.ok(!renewalPromise("current").buy.includes("at this price"));
});

test("the admin confirms a change that people would notice, and only then is it saved", async () => {
  const b = await bought();
  await set("bought", 2500);
  const put = async (body: object) => {
    const answer = await saveTerms(new NextRequest("https://apps.inzite.com/x", { method: "PUT", body: JSON.stringify({ app: app.slug, ...terms, pricePence: 2500, ...body }) }));
    return [answer.status, await answer.json()];
  };
  assert.equal((await put({}))[0], 401);
  await startSession();
  assert.deepEqual(await put({ renewalPrice: "current", pricePence: 3000 }), [200, { confirm: { up: 1, down: 0 } }]);
  assert.equal((await withTerms(app)).renewalPrice, "bought");
  assert.deepEqual((await put({ renewalPrice: "current", pricePence: 3000, isConfirmed: true }))[1], { ok: true, longerTrials: null });
  assert.deepEqual([(await withTerms(app)).renewalPrice, (await withTerms(app)).pricePence], ["current", 3000]);
  assert.deepEqual((await put({ pricePence: 2000 }))[1], { confirm: { up: 0, down: 1 } }, "a page without the setting is asked too");
  assert.deepEqual((await put({ pricePence: 3000, trialDays: 9 }))[1], { ok: true, longerTrials: null }, "nothing that matters to renewals");
  assert.equal((await put({ renewalPrice: "current", licenceDays: 30, isConfirmed: true }))[0], 400);
  const [row] = await (await listLicences(new NextRequest("https://apps.inzite.com/x"))).json();
  assert.equal(row.id, b.id);
  assert.equal(row.nextPrice.pence, renewsAt.getTime() - Date.now() > 31 * DAY ? 3000 : 2500);
});
