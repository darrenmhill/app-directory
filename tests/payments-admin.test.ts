import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, mock, test } from "node:test";
import { NextRequest } from "next/server";

import { GET } from "../src/app/api/admin/payments/route";
import { POST } from "../src/app/api/admin/payments/[id]/route";
import { issue } from "../src/lib/licensing";
import { spendLink } from "../src/lib/licensing/key-link";
import { actOnPayment, listPayments, netOf } from "../src/lib/payments/admin";
import type { Mailer } from "../src/lib/payments/key-email";
import { prisma } from "../src/lib/prisma";
import { createSessionToken } from "../src/lib/session-token";
import { fakeStripe } from "./fake-stripe";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");

process.env.COOKIE_SECRET = "test-secret";
process.env.KEY_LINK_SECRET = randomBytes(32).toString("base64");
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

let made = 0;
const pay = (data: Partial<Parameters<typeof prisma.payment.create>[0]["data"]> = {}) => {
  made += 1;
  return prisma.payment.create({
    data: {
      app: "inziteaudio", stripeInvoiceId: `in_${made}`, stripePaymentIntentId: `pi_${made}`, email: "a@example.com",
      amountPence: 1199, taxPence: 200, country: "GB", currency: "gbp", kind: "new", createdAt: new Date("2027-01-10T12:00:00Z"),
      ...data,
    } as never,
  });
};
const licence = async () => (await issue({ app: "inziteaudio", email: "a@example.com" })).id;

const get = (query = "") => GET(new NextRequest(`https://apps.inzite.com/api/admin/payments${query}`));
const post = (id: string, body: unknown) =>
  POST(new NextRequest(`https://apps.inzite.com/api/admin/payments/${id}`, { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const answer = async (response: Response) => [response.status, await response.json()];

test("net of VAT takes off refunds, then VAT in proportion", () => {
  assert.deepEqual(netOf({ amountPence: 1199, taxPence: 200, refundedPence: 0 }), { grossPence: 1199, vatPence: 200, netPence: 999 });
  assert.deepEqual(netOf({ amountPence: 1199, taxPence: 200, refundedPence: 1199 }), { grossPence: 0, vatPence: 0, netPence: 0 });
  assert.deepEqual(netOf({ amountPence: 1199, taxPence: 200, refundedPence: 600 }), { grossPence: 599, vatPence: 100, netPence: 499 });
  assert.deepEqual(netOf({ amountPence: 0, taxPence: 0, refundedPence: 0 }), { grossPence: 0, vatPence: 0, netPence: 0 });
});

test("totals are for each app, this month in UTC and all time", async () => {
  await pay({ createdAt: new Date("2026-12-31T23:59:59Z") });
  await pay({ createdAt: new Date("2027-01-01T00:00:00Z") });
  await pay({ createdAt: new Date("2027-01-02T00:00:00Z") });
  await pay({ createdAt: new Date("2027-01-03T00:00:00Z"), amountPence: 999, taxPence: 0, refundedPence: 999, status: "refunded" });
  await pay({ app: "another", createdAt: new Date("2026-12-01T00:00:00Z") });
  const { totals } = await listPayments({ page: 1 }, new Date("2027-01-15T00:00:00Z"));
  assert.deepEqual(totals, [
    { app: "another", period: "month", grossPence: 0, vatPence: 0, netPence: 0 },
    { app: "another", period: "all", grossPence: 1199, vatPence: 200, netPence: 999 },
    { app: "inziteaudio", period: "month", grossPence: 2398, vatPence: 400, netPence: 1998 },
    { app: "inziteaudio", period: "all", grossPence: 3597, vatPence: 600, netPence: 2997 },
  ]);
});

test("the list is newest first, by app and status, with the licence and a Stripe link", async () => {
  const licenceId = await licence();
  const old = await pay({ licenceId, createdAt: new Date("2027-01-01T00:00:00Z") });
  const refunded = await pay({ status: "refunded", stripePaymentIntentId: null });
  const other = await pay({ app: "another", createdAt: new Date("2027-01-05T00:00:00Z") });
  const ids = async (q: { app?: string; status?: string }) => (await listPayments({ ...q, page: 1 })).rows.map((r) => r.id);

  assert.deepEqual(await ids({}), [refunded.id, other.id, old.id]);
  assert.deepEqual(await ids({ app: "inziteaudio" }), [refunded.id, old.id]);
  assert.deepEqual(await ids({ status: "refunded" }), [refunded.id]);
  assert.deepEqual(await ids({ app: "another", status: "refunded" }), []);

  const { rows, count } = await listPayments({ app: "inziteaudio", page: 1 });
  assert.equal(count, 2);
  assert.equal(rows[0].licence, null);
  assert.equal(rows[0].stripeUrl, null);
  assert.equal(rows[1].stripeUrl, `https://dashboard.stripe.com/payments/${old.stripePaymentIntentId}`);
  assert.deepEqual(Object.keys(rows[1].licence!).sort(), ["email", "id", "keyEmailError", "keyEmailedAt", "keyEnd"]);
});

test("there are 50 rows to a page", async () => {
  await prisma.payment.createMany({
    data: Array.from({ length: 52 }, (_, n) => ({
      app: "inziteaudio", stripeInvoiceId: `page_${n}`, email: `${n}@example.com`, amountPence: 1199, taxPence: 200,
      country: "GB", currency: "gbp", kind: "new", createdAt: new Date(Date.UTC(2027, 0, 1, 0, n)),
    })),
  });
  const first = await listPayments({ page: 1 }), second = await listPayments({ page: 2 });
  assert.deepEqual([first.rows.length, first.count, second.count], [50, 52, 52]);
  assert.deepEqual(second.rows.map((r) => r.email), ["1@example.com", "0@example.com"]);
});

test("the routes need the admin's cookie", async () => {
  const payment = await pay();
  assert.equal((await get()).status, 401);
  assert.equal((await post(payment.id, { action: "refund" })).status, 401);
  cookie = "forged";
  assert.equal((await get()).status, 401);
  assert.equal((await post(payment.id, { action: "send-key" })).status, 401);
});

test("the list route checks its filters", async () => {
  await pay();
  signIn();
  const response = await get("?app=inziteaudio&status=paid&page=1");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).count, 1);
  assert.equal((await get("?app=&status=")).status, 200);
  for (const query of ["?app=nothing", "?status=lost", "?page=0", "?page=x"]) assert.equal((await get(query)).status, 400, query);
});

test("the action route checks what is asked", async () => {
  const bare = await pay({ stripePaymentIntentId: null });
  signIn();
  assert.equal((await post(bare.id, { action: "delete" })).status, 400);
  assert.equal((await post("none", { action: "refund" })).status, 404);
  assert.equal((await post(bare.id, { action: "refund" })).status, 409);
  assert.equal((await post(bare.id, { action: "send-key" })).status, 409);
  const done = await pay({ status: "refunded" });
  assert.equal((await post(done.id, { action: "refund" })).status, 409);
  // Stripe is not set up here
  assert.equal((await post((await pay()).id, { action: "refund" })).status, 503);
});

const unused = async () => assert.fail("no email is sent");

test("a refund goes to Stripe and leaves the row for the webhook", async () => {
  const payment = await pay();
  const refunded: string[] = [];
  const api = fakeStripe({ refund: async (id) => void refunded.push(id) });
  assert.deepEqual(await answer(await actOnPayment(payment.id, "refund", api, unused)), [200, { ok: true }]);
  assert.deepEqual(refunded, [payment.stripePaymentIntentId]);
  assert.deepEqual(await prisma.payment.findUnique({ where: { id: payment.id } }), payment);
});

test("a refund that Stripe refuses says why", async (t) => {
  t.mock.method(console, "error", () => {});
  const payment = await pay();
  const api = fakeStripe({ refund: async () => { throw new Error("Charge has already been refunded."); } });
  assert.deepEqual(await answer(await actOnPayment(payment.id, "refund", api, unused)), [502, { error: "Stripe did not make the refund: Charge has already been refunded." }]);
});

test("send key again replaces the key and emails a link to it", async () => {
  const licenceId = await licence();
  const payment = await pay({ licenceId });
  const before = await prisma.licence.findUniqueOrThrow({ where: { id: licenceId } });
  const sent: [string, Parameters<Mailer>[1]][] = [];
  const response = await actOnPayment(payment.id, "send-key", null, async (to, mail) => void sent.push([to, mail]));
  const [status, { link, ...rest }] = await answer(response);
  assert.deepEqual([status, rest], [200, { ok: true, emailed: true }]);
  assert.match(link, /^https:\/\/apps\.inzite\.com\/audio\/key\/[A-Za-z0-9_-]{43}$/);
  const now = await prisma.licence.findUniqueOrThrow({ where: { id: licenceId } });
  assert.notEqual(now.keyHash, before.keyHash);
  assert.ok(now.keyEmailedAt);
  assert.deepEqual(sent.map(([to, mail]) => [to, mail.subject]), [["a@example.com", "Your InziteAudio licence"], ["a@example.com", "A new InziteAudio key was made"]]);
  assert.ok(sent[1][1].text.includes(`ending in ${before.keyEnd} `));
  const { key } = (await spendLink(sent[0][1].text.match(/\/key\/([A-Za-z0-9_-]+)/)![1]))!;
  assert.equal(key.replaceAll("-", "").slice(-5), now.keyEnd);
  for (const [, mail] of sent) assert.ok(!`${mail.subject}\n${mail.text}`.includes(key));
});

test("send key again says when the email failed", async (t) => {
  t.mock.method(console, "error", () => {});
  const licenceId = await licence();
  const payment = await pay({ licenceId });
  const response = await actOnPayment(payment.id, "send-key", null, async () => { throw new Error("Mailbox full"); });
  const [status, { link, ...rest }] = await answer(response);
  assert.deepEqual([status, rest], [200, { ok: true, emailed: false }]);
  assert.match(link, /^https:\/\/apps\.inzite\.com\/audio\/key\/[A-Za-z0-9_-]{43}$/);
  assert.equal((await prisma.licence.findUniqueOrThrow({ where: { id: licenceId } })).keyEmailError, "Mailbox full");
});

test("send key again without the link secret says so, and the old key still works", async (t) => {
  t.mock.method(console, "error", () => {});
  const licenceId = await licence();
  const payment = await pay({ licenceId });
  const before = await prisma.licence.findUniqueOrThrow({ where: { id: licenceId } });
  const secret = process.env.KEY_LINK_SECRET;
  process.env.KEY_LINK_SECRET = "short";
  try {
    assert.deepEqual(await answer(await actOnPayment(payment.id, "send-key", null, unused)), [503, { error: "Key links are not set up (KEY_LINK_SECRET). The old key still works." }]);
  } finally {
    process.env.KEY_LINK_SECRET = secret;
  }
  assert.deepEqual(await prisma.licence.findUniqueOrThrow({ where: { id: licenceId } }), before);
});

test("a revoked licence gets no new key", async () => {
  const licenceId = await licence();
  const payment = await pay({ licenceId });
  const before = await prisma.licence.update({ where: { id: licenceId }, data: { isRevoked: true } });
  assert.deepEqual(await answer(await actOnPayment(payment.id, "send-key", null, unused)), [409, { error: "This licence is revoked." }]);
  assert.equal((await prisma.licence.findUniqueOrThrow({ where: { id: licenceId } })).keyHash, before.keyHash);
});
