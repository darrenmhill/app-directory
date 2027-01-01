import assert from "node:assert/strict";
import { after, beforeEach, mock, test } from "node:test";
import { NextRequest } from "next/server";

import { GET as getPlans, POST as postPlan, PUT as putSettings } from "../src/app/api/admin/apps/[slug]/plans/route";
import { PUT as putPlan } from "../src/app/api/admin/apps/[slug]/plans/[id]/route";
import { GET as getSubscriptions } from "../src/app/api/admin/subscriptions/route";
import { POST as postSubscription } from "../src/app/api/admin/subscriptions/[id]/route";
import { findApp } from "../src/lib/apps";
import { listPayments } from "../src/lib/payments/admin";
import { actOnPlanSubscription, checkPlan, createPlan, listSubscriptions, savePlan, savePlanSettings } from "../src/lib/plans/admin";
import { lockOrganisation } from "../src/lib/plans/state";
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

async function empty() {
  await prisma.payment.deleteMany();
  await prisma.planNotice.deleteMany();
  await prisma.planSubscription.deleteMany();
  await prisma.plan.deleteMany();
  await prisma.planApp.deleteMany();
}
beforeEach(async () => {
  cookie = undefined;
  await empty();
});
after(async () => {
  await empty();
  await prisma.$disconnect();
});

const app = findApp("pecc")!;
const good = {
  tier: "team", name: "Team", includedUsers: 3, maxUsers: 5, monthlyPence: 3000, yearlyPence: 30000,
  extraUserMonthlyPence: 500, extraUserYearlyPence: 5000, sortOrder: 1, isOnSale: true,
};
const plan = (data: Partial<typeof good> & { stripeProductId?: string } = {}) => prisma.plan.create({ data: { app: "pecc", ...good, ...data } });
const stored = (id: string) => prisma.plan.findUniqueOrThrow({ where: { id } });

let made = 0;
const subscription = (data: Partial<Parameters<typeof prisma.planSubscription.create>[0]["data"]> = {}) => {
  made += 1;
  return prisma.planSubscription.create({
    data: {
      app: "pecc", account: "org_1", email: "a@example.com", stripeCustomerId: "cus_1", stripeSubscriptionId: `sub_admin_${made}`,
      tier: "team", interval: "month", extraSeats: 1, status: "active", currentPeriodEnd: new Date("2027-02-01T00:00:00Z"), version: 4,
      ...data,
    } as never,
  });
};
const answer = async (response: Response) => [response.status, await response.json()];
const request = (url: string, method = "GET", body?: unknown) =>
  new NextRequest(`https://apps.inzite.com${url}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const slugged = (slug = "pecc") => ({ params: Promise.resolve({ slug }) });

test("a plan is checked", () => {
  assert.deepEqual(checkPlan(good), { plan: good });
  const ok = (change: object) => "plan" in checkPlan({ ...good, ...change });
  assert.ok(ok({ maxUsers: null }));
  assert.ok(ok({ maxUsers: 3 }));
  assert.ok(ok({ monthlyPence: null }));
  assert.ok(ok({ monthlyPence: 0 }));
  assert.ok(ok({ isOnSale: false, monthlyPence: null, yearlyPence: null }));
  assert.ok(ok({ tier: "a".repeat(32) }));
  for (const bad of [
    { includedUsers: 0 }, { includedUsers: 1.5 }, { includedUsers: null }, { maxUsers: 2 }, { monthlyPence: -1 }, { yearlyPence: 1.5 },
    { extraUserMonthlyPence: -1 }, { extraUserYearlyPence: -1 }, { sortOrder: -1 }, { monthlyPence: null, yearlyPence: null },
    { tier: "Team" }, { tier: "a b" }, { tier: "" }, { tier: "a".repeat(33) }, { name: "  " }, { isOnSale: "yes" }, { monthlyPence: "3000" },
  ]) {
    const result = checkPlan({ ...good, ...bad });
    assert.ok("error" in result && result.error.length > 0, JSON.stringify(bad));
  }
});

test("settings are stored, keeping the extra users' product", async () => {
  await prisma.planApp.create({ data: { app: "pecc", extraProductId: "prod_extra" } });
  assert.equal((await savePlanSettings(app, { selfServeMaxUsers: 10, trialDays: 14 })).status, 200);
  const row = await prisma.planApp.findUniqueOrThrow({ where: { app: "pecc" } });
  assert.deepEqual([row.selfServeMaxUsers, row.trialDays, row.extraProductId], [10, 14, "prod_extra"]);
  for (const bad of [{ selfServeMaxUsers: -1, trialDays: 0 }, { selfServeMaxUsers: 5, trialDays: 1.5 }, { selfServeMaxUsers: 5, trialDays: 731 }, {}]) {
    assert.equal((await savePlanSettings(app, bad)).status, 400);
  }
});

test("a plan is added once for each tier", async () => {
  assert.equal((await createPlan(app, good)).status, 200);
  assert.deepEqual((await prisma.plan.findMany()).map((p) => [p.app, p.tier, p.name]), [["pecc", "team", "Team"]]);
  assert.equal((await createPlan(app, { ...good, name: "Other" })).status, 409);
  assert.equal((await createPlan(app, { ...good, tier: "Bad" })).status, 400);
  assert.equal(await prisma.plan.count(), 1);
});

test("saving a plan keeps its tier, and asks Stripe nothing unless the name of a made product changes", async () => {
  const fresh = await plan();
  const billed = await plan({ tier: "pro", name: "Pro", stripeProductId: "prod_pro" });
  const api = fakeStripe();
  assert.equal((await savePlan(app, fresh.id, { ...good, tier: "changed", name: "Team 2", monthlyPence: 3500 }, api)).status, 200);
  assert.equal((await savePlan(app, billed.id, { ...good, name: "Pro", monthlyPence: 4000 }, api)).status, 200);
  assert.deepEqual(api.calls, []);
  assert.deepEqual([(await stored(fresh.id)).tier, (await stored(fresh.id)).name, (await stored(fresh.id)).monthlyPence], ["team", "Team 2", 3500]);
  assert.equal((await stored(billed.id)).monthlyPence, 4000);
});

test("renaming a plan renames its Stripe product first", async () => {
  const p = await plan({ stripeProductId: "prod_team" });
  const asked: [string, string, string][] = [];
  const api = fakeStripe({
    renameProduct: async (id, name) => void asked.push([id, name, (await stored(p.id)).name]),
  });
  assert.equal((await savePlan(app, p.id, { ...good, name: "Crew" }, api)).status, 200);
  assert.deepEqual(asked, [["prod_team", "PE-CC Crew", "Team"]]);
  const after = await stored(p.id);
  assert.deepEqual([after.name, after.stripeProductId], ["Crew", "prod_team"]);
});

test("when Stripe can't rename, nothing of the plan changes", async () => {
  mock.method(console, "error", () => {});
  const p = await plan({ stripeProductId: "prod_team" });
  const api = fakeStripe({ renameProduct: async () => { throw new Error("no permission"); } });
  const [status, body] = await answer(await savePlan(app, p.id, { ...good, name: "Crew", monthlyPence: 1 }, api));
  assert.equal(status, 502);
  assert.match(body.error, /no permission/);
  assert.deepEqual([(await stored(p.id)).name, (await stored(p.id)).monthlyPence], ["Team", 3000]);
  assert.equal((await savePlan(app, p.id, { ...good, name: "Crew" }, null)).status, 503);
  assert.equal((await stored(p.id)).name, "Team");
});

test("a plan of another app can't be saved", async () => {
  const p = await prisma.plan.create({ data: { app: "another", ...good } });
  assert.equal((await savePlan(app, p.id, { ...good, name: "Crew" }, fakeStripe())).status, 404);
  assert.equal((await savePlan(app, "nope", good, fakeStripe())).status, 404);
});

test("cancelling asks Stripe and writes nothing: the webhook records it", async () => {
  await plan();
  const sub = await subscription();
  const ids: string[] = [];
  const api = fakeStripe({ stopRenewal: async (id) => void ids.push(id), cancelNow: async (id) => void ids.push(id) });
  assert.equal((await actOnPlanSubscription(sub.id, "cancel-at-period-end", api)).status, 200);
  assert.equal((await actOnPlanSubscription(sub.id, "cancel-now", api)).status, 200);
  assert.deepEqual(api.calls, ["planSubscription", "stopRenewal", "cancelNow"]);
  assert.deepEqual(ids, [sub.stripeSubscriptionId, sub.stripeSubscriptionId]);
  assert.deepEqual(await prisma.planSubscription.findUniqueOrThrow({ where: { id: sub.id } }), sub);
  assert.equal(await prisma.planNotice.count(), 0);
});

test("cancel at period end drops a waiting change first: Stripe refuses it under a schedule", async () => {
  await plan();
  const sub = await subscription();
  const facts = await fakeStripe().planSubscription(sub.stripeSubscriptionId);
  const released: string[] = [];
  const api = fakeStripe({
    planSubscription: async () => ({ ...facts, scheduleId: "sub_sched_1" }),
    releasePlanSchedule: async (id) => void released.push(id),
  });
  assert.equal((await actOnPlanSubscription(sub.id, "cancel-at-period-end", api)).status, 200);
  assert.deepEqual(api.calls, ["planSubscription", "releasePlanSchedule", "stopRenewal"]);
  assert.deepEqual(released, ["sub_sched_1"]);
});

test("a cancellation that can't be made says why", async () => {
  mock.method(console, "error", () => {});
  await plan();
  const sub = await subscription();
  const ended = await subscription({ account: "org_2", status: "ended" });
  const failing = fakeStripe({ cancelNow: async () => { throw new Error("card network down"); } });
  const [status, body] = await answer(await actOnPlanSubscription(sub.id, "cancel-now", failing));
  assert.equal(status, 502);
  assert.match(body.error, /card network down/);
  assert.equal((await actOnPlanSubscription(sub.id, "cancel-now", null)).status, 503);
  assert.equal((await actOnPlanSubscription(ended.id, "cancel-now", fakeStripe())).status, 409);
  assert.equal((await actOnPlanSubscription("nope", "cancel-now", fakeStripe())).status, 404);
});

test("send state again queues the state with the current version, without Stripe or a change", async () => {
  await plan();
  const sub = await subscription();
  assert.equal((await actOnPlanSubscription(sub.id, "send-state", null)).status, 200);
  const [notice, ...rest] = await prisma.planNotice.findMany();
  assert.equal(rest.length, 0);
  assert.deepEqual([notice.app, notice.account, notice.version, notice.sentAt], ["pecc", "org_1", 4, null]);
  const state = JSON.parse(notice.body);
  assert.deepEqual([state.tier, state.seats, state.status, state.version], ["team", 4, "active", 4]);
  assert.ok(notice.nextAttemptAt <= new Date());
  assert.deepEqual(await prisma.planSubscription.findUniqueOrThrow({ where: { id: sub.id } }), sub);
});

test("only the subscription the app is told of can be sent again", async () => {
  await plan();
  const old = await subscription({ status: "ended", createdAt: new Date("2026-01-01T00:00:00Z") });
  const live = await subscription();
  const ended = await subscription({ account: "org_2", status: "ended" });
  assert.equal((await actOnPlanSubscription(old.id, "send-state", null)).status, 409);
  assert.equal((await actOnPlanSubscription(live.id, "send-state", null)).status, 200);
  assert.equal((await actOnPlanSubscription(ended.id, "send-state", null)).status, 200);
  assert.equal(await prisma.planNotice.count(), 2);
});

test("subscriptions are listed with seats, unsent notices and a Stripe link", async () => {
  await plan();
  await plan({ tier: "pro", name: "Pro", includedUsers: 10, maxUsers: 20 });
  const a = await subscription({ createdAt: new Date("2027-01-01T00:00:00Z"), pendingTier: "pro", pendingExtraSeats: 0, pendingFrom: new Date("2027-02-01T00:00:00Z") });
  const b = await subscription({ app: "another", tier: "gone", createdAt: new Date("2027-01-02T00:00:00Z") });
  const notice = { app: "pecc", account: "org_1", version: 4, body: "{}", nextAttemptAt: new Date() };
  await prisma.planNotice.createMany({ data: [notice, notice, { ...notice, sentAt: new Date() }] });

  const { rows, count } = await listSubscriptions({ page: 1 });
  assert.equal(count, 2);
  assert.deepEqual(rows.map((r) => [r.id, r.seats, r.unsent]), [[b.id, null, 0], [a.id, 4, 2]]);
  assert.deepEqual([rows[1].account, rows[1].email, rows[1].tier, rows[1].interval, rows[1].status, rows[1].pendingTier], ["org_1", "a@example.com", "team", "month", "active", "pro"]);
  assert.equal(rows[1].stripeUrl, `https://dashboard.stripe.com/subscriptions/${a.stripeSubscriptionId}`);
  assert.deepEqual((await listSubscriptions({ app: "pecc", page: 1 })).rows.map((r) => r.id), [a.id]);
});

test("payments show a plan payment's subscription, by app", async () => {
  await plan();
  const sub = await subscription();
  await prisma.payment.create({
    data: { app: "pecc", planSubscriptionId: sub.id, stripeInvoiceId: "in_plan", email: "a@example.com", amountPence: 3600, taxPence: 600, country: "GB", currency: "gbp", kind: "change" },
  });
  const { rows } = await listPayments({ app: "pecc", page: 1 });
  assert.deepEqual(rows.map((r) => [r.kind, r.licence, r.planSubscription]), [["change", null, { account: "org_1", tier: "team", interval: "month" }]]);
  assert.equal((await listPayments({ app: "inziteaudio", page: 1 })).count, 0);
});

test("the routes need the admin's cookie", async () => {
  const p = await plan();
  const sub = await subscription();
  const statuses = [
    await getPlans(request("/api/admin/apps/pecc/plans"), slugged()),
    await putSettings(request("/api/admin/apps/pecc/plans", "PUT", { selfServeMaxUsers: 1, trialDays: 1 }), slugged()),
    await postPlan(request("/api/admin/apps/pecc/plans", "POST", { ...good, tier: "x" }), slugged()),
    await putPlan(request(`/api/admin/apps/pecc/plans/${p.id}`, "PUT", good), { params: Promise.resolve({ slug: "pecc", id: p.id }) }),
    await getSubscriptions(request("/api/admin/subscriptions")),
    await postSubscription(request(`/api/admin/subscriptions/${sub.id}`, "POST", { action: "send-state" }), { params: Promise.resolve({ id: sub.id }) }),
  ].map((r) => r.status);
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 401]);
  assert.deepEqual([await prisma.plan.count(), await prisma.planApp.count(), await prisma.planNotice.count()], [1, 0, 0]);
});

test("the routes, signed in", async () => {
  signIn();
  assert.equal((await postPlan(request("/api/admin/apps/pecc/plans", "POST", good), slugged())).status, 200);
  assert.equal((await putSettings(request("/api/admin/apps/pecc/plans", "PUT", { selfServeMaxUsers: 7, trialDays: 3 }), slugged())).status, 200);
  const [status, body] = await answer(await getPlans(request("/api/admin/apps/pecc/plans"), slugged()));
  assert.equal(status, 200);
  assert.deepEqual([body.app.name, body.settings, body.plans.length], ["PE-CC", { selfServeMaxUsers: 7, trialDays: 3 }, 1]);
  const { id } = body.plans[0];
  const saved = await putPlan(request(`/api/admin/apps/pecc/plans/${id}`, "PUT", { ...good, monthlyPence: 1 }), { params: Promise.resolve({ slug: "pecc", id }) });
  assert.equal(saved.status, 200);
  // Only plan apps have plans
  for (const slug of ["inziteaudio", "nope"]) assert.equal((await getPlans(request(`/api/admin/apps/${slug}/plans`), slugged(slug))).status, 404);

  const sub = await subscription();
  const act = (body: unknown) => postSubscription(request(`/api/admin/subscriptions/${sub.id}`, "POST", body), { params: Promise.resolve({ id: sub.id }) });
  assert.equal((await act({ action: "send-state" })).status, 200);
  assert.equal((await act({ action: "cancel-now" })).status, 503);
  assert.equal((await act({ action: "delete" })).status, 400);
  const [, list] = await answer(await getSubscriptions(request("/api/admin/subscriptions?app=pecc")));
  assert.equal(list.count, 1);
  assert.equal((await getSubscriptions(request("/api/admin/subscriptions?app=nope"))).status, 400);
});

const notices = async () =>
  (await prisma.planNotice.findMany({ orderBy: { account: "asc" } })).map((n) => {
    const state = JSON.parse(n.body);
    return [n.account, n.version, state.version, state.seats, state.pendingSeats];
  });

test("a change of included users tells every live subscription on the plan, under its own version", async () => {
  const p = await plan({ maxUsers: 20 });
  await plan({ tier: "pro", name: "Pro", includedUsers: 10, maxUsers: 30 });
  const one = await subscription();
  const two = await subscription({ account: "org_2", status: "past_due", extraSeats: 0, version: 9 });
  // Moves to this plan at the period's end: what waits for it has other seats too
  await subscription({ account: "org_3", tier: "pro", extraSeats: 0, pendingTier: "team", pendingFrom: new Date("2027-02-01T00:00:00Z") });
  await subscription({ account: "org_4", status: "ended" });
  await subscription({ account: "org_5", status: "ended", duplicateOf: one.id, version: 0 });
  await subscription({ account: "org_6", tier: "pro" });
  await subscription({ account: "org_7", app: "another" });

  assert.equal((await savePlan(app, p.id, { ...good, maxUsers: 20, includedUsers: 6 }, fakeStripe())).status, 200);
  assert.deepEqual(await notices(), [["org_1", 4, 4, 7, null], ["org_2", 9, 9, 6, null], ["org_3", 4, 4, 10, 6]]);
  assert.deepEqual(await prisma.planSubscription.findUniqueOrThrow({ where: { id: one.id } }), one);
  assert.deepEqual(await prisma.planSubscription.findUniqueOrThrow({ where: { id: two.id } }), two);
});

test("a change of most users tells them too; a change of name, price or sale tells nobody", async () => {
  const p = await plan();
  await subscription();
  for (const change of [{ name: "Crew" }, { monthlyPence: 1, yearlyPence: 2, extraUserMonthlyPence: 3 }, { sortOrder: 7, isOnSale: false }]) {
    assert.equal((await savePlan(app, p.id, { ...good, ...change }, fakeStripe())).status, 200);
  }
  assert.equal(await prisma.planNotice.count(), 0);
  assert.equal((await savePlan(app, p.id, { ...good, maxUsers: 8 }, fakeStripe())).status, 200);
  assert.deepEqual(await notices(), [["org_1", 4, 4, 4, null]]);
});

test("the notice of a plan change is the newest of its version", async () => {
  const p = await plan();
  await subscription();
  await prisma.planNotice.create({ data: { app: "pecc", account: "org_1", version: 4, body: "{}", nextAttemptAt: new Date() } });
  assert.equal((await savePlan(app, p.id, { ...good, includedUsers: 4 }, fakeStripe())).status, 200);
  const [newest] = await prisma.planNotice.findMany({ orderBy: [{ version: "desc" }, { createdAt: "desc" }] });
  assert.equal(JSON.parse(newest.body).seats, 5);
});

test("a plan can't be left with subscriptions above its most users", async () => {
  mock.method(console, "error", () => {});
  const p = await plan({ maxUsers: 10, stripeProductId: "prod_team" });
  await subscription({ extraSeats: 5 });
  await subscription({ account: "org_2", extraSeats: 1 });
  await subscription({ account: "org_3", extraSeats: 7, status: "ended" });
  const api = fakeStripe();
  // Lower the most, or raise the included: both would leave org_1 above it
  for (const change of [{ maxUsers: 7 }, { includedUsers: 6, maxUsers: 10 }]) {
    const [status, body] = await answer(await savePlan(app, p.id, { ...good, name: "Crew", ...change }, api));
    assert.equal(status, 409);
    assert.match(body.error, /^1 subscription /);
  }
  assert.deepEqual(api.calls, []);
  assert.deepEqual([(await stored(p.id)).name, (await stored(p.id)).maxUsers, await prisma.planNotice.count()], ["Team", 10, 0]);
  assert.equal((await savePlan(app, p.id, { ...good, maxUsers: 8 }, api)).status, 200);
  assert.equal((await savePlan(app, p.id, { ...good, maxUsers: null }, api)).status, 200);
});

test("when a state can't be made, the plan is not saved", async () => {
  mock.method(console, "error", () => {});
  const p = await plan();
  await subscription({ pendingTier: "gone", pendingFrom: new Date("2027-02-01T00:00:00Z") });
  assert.equal((await savePlan(app, p.id, { ...good, includedUsers: 4 }, fakeStripe())).status, 500);
  assert.deepEqual([(await stored(p.id)).includedUsers, await prisma.planNotice.count()], [3, 0]);
});

test("a seat change being stored while the plan is saved is waited for, and counted", async () => {
  const p = await plan({ maxUsers: 10 });
  const sub = await subscription();
  let locked!: () => void, release!: () => void;
  const isLocked = new Promise<void>((resolve) => (locked = resolve));
  const gate = new Promise<void>((resolve) => (release = resolve));
  // As the webhook does: under the organisation's lock
  const storing = prisma.$transaction(async (tx) => {
    await lockOrganisation(tx, "pecc", "org_1");
    await tx.planSubscription.update({ where: { id: sub.id }, data: { extraSeats: 6 } });
    locked();
    await gate;
  });
  await isLocked;
  const saving = savePlan(app, p.id, { ...good, maxUsers: 8 }, fakeStripe());
  await new Promise((resolve) => setTimeout(resolve, 300));
  release();
  await storing;
  assert.equal((await saving).status, 409);
  assert.deepEqual([(await stored(p.id)).maxUsers, await prisma.planNotice.count()], [10, 0]);
});

test("an organisation that joins the tier while a lock is waited for is locked too", async () => {
  const p = await plan({ maxUsers: 10 });
  await subscription();
  const hold = (account: string, work: (tx: Parameters<typeof lockOrganisation>[0]) => Promise<unknown>) => {
    let release!: () => void, locked!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve)), isLocked = new Promise<void>((resolve) => (locked = resolve));
    const ended = prisma.$transaction(async (tx) => {
      await lockOrganisation(tx, "pecc", account);
      await work(tx);
      locked();
      await gate;
    });
    return { isLocked, done: () => (release(), ended) };
  };
  const first = hold("org_1", async () => {});
  await first.isLocked;
  const saving = savePlan(app, p.id, { ...good, maxUsers: 8 }, fakeStripe());
  await new Promise((resolve) => setTimeout(resolve, 200));
  // It joins now, and is then being given more seats
  const joined = await subscription({ account: "org_2" });
  const second = hold("org_2", (tx) => tx.planSubscription.update({ where: { id: joined.id }, data: { extraSeats: 6 } }));
  await second.isLocked;
  await first.done();
  await new Promise((resolve) => setTimeout(resolve, 200));
  await second.done();
  assert.equal((await saving).status, 409);
  assert.deepEqual([(await stored(p.id)).maxUsers, await prisma.planNotice.count()], [10, 0]);
});

test("with a subscription already above the most, only a save that makes it worse is refused", async () => {
  const p = await plan();
  // 3 included and 5 extra, above the most of 5
  await subscription({ extraSeats: 5 });
  const save = async (change: { includedUsers?: number; maxUsers?: number | null }) => (await savePlan(app, p.id, { ...good, ...change }, fakeStripe())).status;
  assert.equal(await save({ maxUsers: 4 }), 409);
  assert.equal(await save({ includedUsers: 4 }), 409);
  assert.equal(await save({ maxUsers: 6 }), 200);
  assert.equal(await save({ maxUsers: 6, includedUsers: 2 }), 200);
  // Lower, but the included users go down by more
  assert.equal(await save({ maxUsers: 5, includedUsers: 1 }), 200);
  assert.equal(await save({ maxUsers: null, includedUsers: 1 }), 200);
});

test("a plan that isn't saved after its product was renamed gets its old name back in Stripe", async () => {
  const logged = mock.method(console, "error", () => {});
  const p = await plan({ stripeProductId: "prod_team" });
  await subscription({ pendingTier: "gone", pendingFrom: new Date("2027-02-01T00:00:00Z") });
  const names: string[] = [];
  const api = fakeStripe({ renameProduct: async (_id, name) => void names.push(name) });
  assert.equal((await savePlan(app, p.id, { ...good, name: "Crew", includedUsers: 4 }, api)).status, 500);
  assert.deepEqual(names, ["PE-CC Crew", "PE-CC Team"]);
  assert.deepEqual([(await stored(p.id)).name, (await stored(p.id)).includedUsers], ["Team", 3]);

  // The old name can't be put back either: the answer is the same, and the log says so
  logged.mock.resetCalls();
  let calls = 0;
  const failing = fakeStripe({ renameProduct: async () => { if (++calls > 1) throw new Error("gone away"); } });
  assert.equal((await savePlan(app, p.id, { ...good, name: "Crew", includedUsers: 4 }, failing)).status, 500);
  assert.equal(calls, 2);
  assert.ok(logged.mock.calls.some((c) => c.arguments.join(" ").includes("gone away")));
});
