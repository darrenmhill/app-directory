import assert from "node:assert/strict";
import { after, beforeEach, mock, test } from "node:test";
import { NextRequest } from "next/server";

import { GET, PATCH, POST } from "../src/app/api/admin/partners/route";
import { findPartner, partnerByToken, statement, settle, WAIT_DAYS } from "../src/lib/payments/partners";
import { prisma } from "../src/lib/prisma";
import { createSessionToken } from "../src/lib/session-token";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.COOKIE_SECRET = "test-secret";
let cookie: string | undefined;
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "cookies", async () => ({ get: () => (cookie ? { value: cookie } : undefined) }));

beforeEach(async () => {
  cookie = createSessionToken("test-secret", 60_000);
  await prisma.payment.deleteMany();
  await prisma.partner.deleteMany();
});
after(() => prisma.$disconnect());

const now = new Date("2027-06-15T12:00:00Z"), daysAgo = (n: number) => new Date(now.getTime() - n * 86400_000);
const call = async (handler: (request: NextRequest) => Promise<Response>, method: string, body?: object) => {
  const response = await handler(new NextRequest("https://apps.inzite.com/api/admin/partners", { method, body: body && JSON.stringify(body) }));
  return [response.status, await response.json()];
};
const pod = { app: "inziteaudio", name: "The Pod", code: " pod-10 ", discountPercent: 10, sharePercent: 20 };
const add = async () => (await call(POST, "POST", pod))[1].id as string;
let n = 0;
const sale = (partnerId: string, createdAt: Date, extra: object = {}) =>
  prisma.payment.create({ data: { app: "inziteaudio", stripeInvoiceId: `in_p${++n}`, email: "buyer@example.com", amountPence: 1619, taxPence: 270, country: "GB", currency: "gbp", kind: "new", createdAt, partnerId, partnerSharePence: 270, ...extra } });
const sums = async (id: string) => {
  const { sales, waitingPence, owedPence, paidPence } = await statement(id, now);
  return [sales, waitingPence, owedPence, paidPence];
};

test("only the admin sees or changes partners", async () => {
  cookie = undefined;
  assert.equal((await GET()).status, 401);
  assert.equal((await call(POST, "POST", pod))[0], 401);
  assert.equal((await call(PATCH, "PATCH", { id: "x", action: "edit" }))[0], 401);
});

test("a partner is added with a tidy code, which only one can have", async () => {
  const id = await add();
  assert.equal((await findPartner("POD-10", "inziteaudio"))?.id, id);
  assert.equal((await findPartner(" pod-10", "inziteaudio"))?.id, id);
  for (const no of ["", "pod", "pod 10", null, ["POD-10"]]) assert.equal(await findPartner(no, "inziteaudio"), null);
  assert.deepEqual(await call(POST, "POST", pod), [409, { error: "Another partner has that code." }]);
  for (const wrong of [{ app: "nothing" }, { app: "pecc" }, { code: "a b" }, { code: "ab" }, { discountPercent: 11 }, { sharePercent: 0 }, { sharePercent: 81 }, { name: " " }]) {
    assert.equal((await call(POST, "POST", { ...pod, code: "OTHER", ...wrong }))[0], 400, JSON.stringify(wrong));
  }
});

test("a code works for its own app only", async () => {
  const id = await add();
  assert.equal(await findPartner("POD-10", "another"), null);
  assert.equal((await prisma.partner.findUniqueOrThrow({ where: { id } })).app, "inziteaudio");
});

test("a code that is switched off isn't found, and can come back", async () => {
  const id = await add();
  const edit = (isActive: boolean) => call(PATCH, "PATCH", { action: "edit", id, name: "Pod", discountPercent: 20, sharePercent: 25, isActive });
  assert.equal((await edit(false))[0], 200);
  assert.equal(await findPartner("POD-10", "inziteaudio"), null);
  await edit(true);
  assert.equal((await findPartner("POD-10", "inziteaudio"))?.sharePercent, 25);
});

test("a share waits 30 days, then is owed until it is marked as paid", async () => {
  const id = await add();
  await sale(id, daysAgo(WAIT_DAYS - 1));
  await sale(id, daysAgo(WAIT_DAYS));
  await sale(id, daysAgo(60));
  assert.deepEqual(await sums(id), [3, 270, 540, 0]);
  // Something changed since the admin looked.
  assert.equal(await settle(id, 270, now), false);
  assert.equal(await settle(id, 540, now), true);
  assert.deepEqual(await sums(id), [3, 270, 0, 540]);
  assert.equal(await settle(id, 540, now), false);
  assert.equal(await settle(id, 0, now), false);
});

test("a refund lowers the share, and comes off the next payment when it was paid already", async () => {
  const id = await add();
  await sale(id, daysAgo(40), { refundedPence: 1619, status: "refunded" });
  const half = await sale(id, daysAgo(40), { amountPence: 1600, refundedPence: 800, status: "partly_refunded" });
  assert.deepEqual(await sums(id), [1, 0, 135, 0]);
  await settle(id, 135, now);
  await prisma.payment.update({ where: { id: half.id }, data: { refundedPence: 1600, status: "refunded" } });
  assert.deepEqual(await sums(id), [0, 0, -135, 135]);
  await sale(id, daysAgo(35));
  assert.deepEqual(await sums(id), [1, 0, 135, 135]);
  assert.equal(await settle(id, 135, now), true);
  assert.deepEqual(await sums(id), [1, 0, 0, 270]);
});

test("two clicks at once pay once", async () => {
  const id = await add();
  await sale(id, daysAgo(40));
  const done = await Promise.all([settle(id, 270, now), settle(id, 270, now)]);
  assert.deepEqual(done.sort(), [false, true]);
  assert.deepEqual(await sums(id), [1, 0, 0, 270]);
});

test("one partner's sales never count for another", async () => {
  const a = await add(), b = (await call(POST, "POST", { ...pod, code: "OTHER" }))[1].id;
  await sale(a, daysAgo(40));
  assert.deepEqual(await sums(b), [0, 0, 0, 0]);
});

test("the partner's page finds its partner by the token alone, and tells nothing of customers", async () => {
  const id = await add();
  await sale(id, daysAgo(40));
  const { pageToken } = await prisma.partner.findUniqueOrThrow({ where: { id } });
  assert.match(pageToken, /^[A-Za-z0-9_-]{43}$/);
  assert.equal((await partnerByToken(pageToken))?.id, id);
  for (const no of ["", id, "POD-10", "x".repeat(43)]) assert.equal(await partnerByToken(no), null);
  const told = await statement(id, now);
  assert.deepEqual(told.months, [{ month: "2027-05", sales: 1, earnedPence: 270 }]);
  assert.doesNotMatch(JSON.stringify(told), /buyer|example|GB|in_p/);
});

test("the admin can let a partner set up payouts again", async () => {
  const id = await add();
  await prisma.partner.update({ where: { id }, data: { stripePayeeId: "acct_1", isPayeeReady: true } });
  assert.equal((await call(PATCH, "PATCH", { action: "reset-payouts", id }))[0], 200);
  const { stripePayeeId, isPayeeReady } = await prisma.partner.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([stripePayeeId, isPayeeReady], [null, false]);
});

test("the admin's list has what each is owed, and Mark as paid refuses a sum that has changed", async () => {
  const id = await add();
  await sale(id, new Date(Date.now() - 40 * 86400_000));
  const [row] = await (await GET()).json();
  assert.deepEqual([row.id, row.code, row.owedPence], [id, "POD-10", 270]);
  assert.equal((await call(PATCH, "PATCH", { action: "paid", id, pence: 269 }))[0], 409);
  assert.equal((await call(PATCH, "PATCH", { action: "paid", id, pence: 270 }))[0], 200);
  assert.equal((await call(PATCH, "PATCH", { action: "paid", id: "nobody", pence: 270 }))[0], 409);
});

test("a new link ends the old one at once", async () => {
  const id = await add(), old = (await prisma.partner.findUniqueOrThrow({ where: { id } })).pageToken;
  assert.equal((await call(PATCH, "PATCH", { action: "new-link", id }))[0], 200);
  const { pageToken } = await prisma.partner.findUniqueOrThrow({ where: { id } });
  assert.equal(await partnerByToken(old), null);
  assert.equal((await partnerByToken(pageToken))?.id, id);
});
