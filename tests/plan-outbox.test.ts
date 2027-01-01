import assert from "node:assert/strict";
import { createPublicKey, randomBytes, verify } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, beforeEach, test } from "node:test";

import { signingKey } from "../src/lib/licensing/pass";
import { postNotice, retryWait, sendDue } from "../src/lib/plans/outbox";
import { stateBody } from "../src/lib/plans/state";
import { prisma } from "../src/lib/prisma";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.LICENCE_PRIVATE_KEY ??= randomBytes(32).toString("base64");

const env = process.env as Record<string, string | undefined>;
const URL_PECC = "https://pecc.example/billing/notice";
const nodeEnv = env.NODE_ENV;

const T = new Date("2027-01-05T12:00:00Z");
const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

const state = (version: number, extra: object = {}) => ({
  app: "pecc", account: "org_1", tier: "team", interval: "month", seats: 3, status: "active", currentPeriodEnd: 1830297600,
  pendingTier: null, pendingInterval: null, pendingSeats: null, pendingFrom: null, version, issued: seconds(new Date(T.getTime() - 5 * DAY)), ...extra,
});

async function notice(version: number, extra: { account?: string; app?: string; attempts?: number; nextAttemptAt?: Date; createdAt?: Date } = {}) {
  const { account = "org_1", app = "pecc", attempts = 0, nextAttemptAt = T, createdAt = new Date(T.getTime() - MIN) } = extra;
  return prisma.planNotice.create({
    data: { app, account, version, body: JSON.stringify(state(version, { app, account })), attempts, nextAttemptAt, createdAt },
  });
}

interface Posted { url: string; body: string; signature: string }
function poster(status: number | (() => Promise<number>) = 200) {
  const posted: Posted[] = [];
  const post = async (url: string, body: string, signature: string) => {
    posted.push({ url, body, signature });
    return typeof status === "number" ? status : status();
  };
  return { posted, post };
}

const row = (id: string) => prisma.planNotice.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  await prisma.planNotice.deleteMany();
  env.PLAN_WEBHOOK_URL_PECC = URL_PECC;
  if (nodeEnv === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = nodeEnv;
});
after(async () => {
  await prisma.planNotice.deleteMany();
  await prisma.$disconnect();
});

test("a due notice is posted, signed over the exact body, with issued set to the send time", async () => {
  const n = await notice(4);
  const { posted, post } = poster(204);
  assert.deepEqual(await sendDue(T, post), { sent: 1, failed: 0 });

  assert.equal(posted.length, 1);
  const [{ url, body, signature }] = posted;
  assert.equal(url, URL_PECC);
  // Everything as stored, except issued, which is now, so that a long outage never makes it too old.
  assert.deepEqual(JSON.parse(body), { ...JSON.parse(n.body), issued: seconds(T) });
  assert.deepEqual(Object.keys(JSON.parse(body)), Object.keys(JSON.parse(n.body)));
  assert.ok(verify(null, Buffer.from(body), createPublicKey(signingKey()), Buffer.from(signature, "base64url")));

  const stored = await row(n.id);
  assert.equal(stored.sentAt?.getTime(), T.getTime());
  assert.equal(stored.lastError, null);
  assert.equal(stored.body, n.body, "the stored body is kept as written");

  // Sent: never again.
  assert.deepEqual(await sendDue(new Date(T.getTime() + HOUR), post), { sent: 0, failed: 0 });
  assert.equal(posted.length, 1);
});

test("what is posted is the state as it is written for a subscription, except issued", async () => {
  const plan = await prisma.plan.create({ data: { app: "pecc", tier: "outbox", name: "Outbox", includedUsers: 3, maxUsers: 9, monthlyPence: 100, sortOrder: 1 } });
  const sub = {
    id: "x", app: "pecc", account: "org_1", email: "a@example.com", stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_x", tier: "outbox", interval: "month", extraSeats: 2,
    status: "active", currentPeriodEnd: T, pendingTier: null, pendingInterval: null, pendingExtraSeats: 1, pendingFrom: T, lockedAt: null, duplicateOf: null, version: 7, createdAt: T, updatedAt: T,
  };
  try {
    const body = await stateBody(prisma, sub);
    assert.deepEqual(Object.keys(JSON.parse(body)).sort(), Object.keys(state(7)).sort());
    await prisma.planNotice.create({ data: { app: "pecc", account: "org_1", version: 7, body, nextAttemptAt: T, createdAt: T } });
    const { posted, post } = poster();
    await sendDue(T, post);
    assert.deepEqual(JSON.parse(posted[0].body), { ...JSON.parse(body), issued: seconds(T) });
    assert.deepEqual([JSON.parse(body).seats, JSON.parse(body).pendingSeats], [5, 4]);
  } finally {
    await prisma.plan.delete({ where: { id: plan.id } });
  }
});

test("a notice not yet due waits", async () => {
  await notice(1, { nextAttemptAt: new Date(T.getTime() + 1000) });
  const { posted, post } = poster();
  assert.deepEqual(await sendDue(T, post), { sent: 0, failed: 0 });
  assert.equal(posted.length, 0);
});

test("a failure is retried after 1 minute, then 2, doubling", async () => {
  const n = await notice(1);
  const { posted, post } = poster(500);

  assert.deepEqual(await sendDue(T, post), { sent: 0, failed: 1 });
  let stored = await row(n.id);
  assert.equal(stored.sentAt, null);
  assert.equal(stored.attempts, 1);
  assert.equal(stored.nextAttemptAt.getTime(), T.getTime() + MIN);
  assert.equal(stored.lastError, "HTTP 500");

  // Not due before then.
  assert.deepEqual(await sendDue(new Date(T.getTime() + MIN - 1), post), { sent: 0, failed: 0 });

  const second = new Date(T.getTime() + MIN);
  assert.deepEqual(await sendDue(second, post), { sent: 0, failed: 1 });
  stored = await row(n.id);
  assert.equal(stored.attempts, 2);
  assert.equal(stored.nextAttemptAt.getTime(), second.getTime() + 2 * MIN);
  assert.equal(posted.length, 2);
});

test("a thrown error (timeout, refused redirect) counts as a failure, with its message", async () => {
  const n = await notice(1);
  const { post } = poster(async () => {
    throw new Error("The operation was aborted due to timeout");
  });
  assert.deepEqual(await sendDue(T, post), { sent: 0, failed: 1 });
  const stored = await row(n.id);
  assert.equal(stored.attempts, 1);
  assert.equal(stored.lastError, "The operation was aborted due to timeout");
});

test("the wait between attempts stops growing at 1 hour", async () => {
  const n = await notice(1, { attempts: 6 });
  const { post } = poster(503);
  await sendDue(T, post);
  const stored = await row(n.id);
  assert.equal(stored.attempts, 7);
  assert.equal(stored.nextAttemptAt.getTime(), T.getTime() + HOUR);
});

test("of two versions for one account only the newer is posted; the older is marked sent, superseded", async () => {
  const old = await notice(1, { attempts: 3 });
  const newer = await notice(2);
  const other = await notice(7, { account: "org_2" });
  const { posted, post } = poster();

  assert.deepEqual(await sendDue(T, post), { sent: 2, failed: 0 });
  assert.deepEqual(posted.map((p) => [JSON.parse(p.body).account, JSON.parse(p.body).version]).sort(), [["org_1", 2], ["org_2", 7]]);

  const stale = await row(old.id);
  assert.equal(stale.sentAt?.getTime(), T.getTime());
  assert.equal(stale.lastError, "superseded by version 2");
  assert.equal(stale.attempts, 3);
  assert.ok((await row(newer.id)).sentAt);
  assert.ok((await row(other.id)).sentAt);
});

test("an older notice that is due is superseded by a newer one still waiting for its retry", async () => {
  const old = await notice(1);
  const newer = await notice(2, { attempts: 2, nextAttemptAt: new Date(T.getTime() + 2 * MIN) });
  const { posted, post } = poster();

  assert.deepEqual(await sendDue(T, post), { sent: 0, failed: 0 });
  assert.equal(posted.length, 0);
  assert.equal((await row(old.id)).lastError, "superseded by version 2");
  assert.equal((await row(newer.id)).sentAt, null);

  assert.deepEqual(await sendDue(new Date(T.getTime() + 2 * MIN), post), { sent: 1, failed: 0 });
  assert.equal(JSON.parse(posted[0].body).version, 2);
});

test("a notice older than 3 days is given up, left unsent, and never tried again", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const n = await notice(1, { attempts: 40, createdAt: new Date(T.getTime() - 3 * DAY - 1000) });
  const { posted, post } = poster();

  assert.deepEqual(await sendDue(T, post), { sent: 0, failed: 0 });
  assert.equal(posted.length, 0);
  const stored = await row(n.id);
  assert.equal(stored.sentAt, null);
  assert.equal(stored.lastError, "gave up");
  assert.equal(stored.attempts, 40);
  assert.equal(warn.mock.callCount(), 1);

  assert.deepEqual(await sendDue(new Date(T.getTime() + DAY), post), { sent: 0, failed: 0 });
  assert.equal(posted.length, 0);
});

test("a newer notice is still sent after an older one was given up", async (t) => {
  t.mock.method(console, "warn", () => {});
  const old = await notice(1, { createdAt: new Date(T.getTime() - 4 * DAY) });
  await sendDue(T, poster().post);
  assert.equal((await row(old.id)).lastError, "gave up");

  await notice(2);
  const { posted, post } = poster();
  assert.deepEqual(await sendDue(T, post), { sent: 1, failed: 0 });
  assert.equal(JSON.parse(posted[0].body).version, 2);
});

test("without a webhook URL nothing is sent or counted, and it is logged once", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  delete env.PLAN_WEBHOOK_URL_PECC;
  const a = await notice(1);
  const b = await notice(2);
  await notice(3, { account: "org_2" });
  const { posted, post } = poster();

  assert.deepEqual(await sendDue(T, post), { sent: 0, failed: 0 });
  assert.equal(posted.length, 0);
  assert.equal(warn.mock.callCount(), 1);
  for (const id of [a.id, b.id]) {
    const stored = await row(id);
    assert.equal(stored.sentAt, null);
    assert.equal(stored.attempts, 0);
    assert.equal(stored.lastError, null);
  }

  // Once it is set, the newest goes.
  env.PLAN_WEBHOOK_URL_PECC = URL_PECC;
  assert.deepEqual(await sendDue(T, post), { sent: 2, failed: 0 });
});

test("an app without a URL never holds up another app's notices", async (t) => {
  t.mock.method(console, "warn", () => {});
  delete env.PLAN_WEBHOOK_URL_OTHER;
  for (let i = 0; i < 60; i++) await notice(1, { app: "other", account: `org_${i}`, createdAt: new Date(T.getTime() - 2 * MIN) });
  await notice(1);
  const { posted, post } = poster();
  assert.deepEqual(await sendDue(T, post), { sent: 1, failed: 0 });
  assert.equal(posted[0].url, URL_PECC);
  assert.equal(await prisma.planNotice.count({ where: { app: "other", sentAt: null, lastError: null } }), 60);
});

test("only https, except http when NODE_ENV is test", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  env.PLAN_WEBHOOK_URL_PECC = "http://pecc.example/billing/notice";
  env.NODE_ENV = "production";
  await notice(1);
  const { posted, post } = poster();
  assert.deepEqual(await sendDue(T, post), { sent: 0, failed: 0 });
  assert.equal(warn.mock.callCount(), 1);

  env.NODE_ENV = "test";
  assert.deepEqual(await sendDue(T, post), { sent: 1, failed: 0 });
  assert.equal(posted[0].url, "http://pecc.example/billing/notice");

  env.PLAN_WEBHOOK_URL_PECC = "not a url";
  await notice(2);
  assert.deepEqual(await sendDue(T, post), { sent: 0, failed: 0 });
});

test("two runs side by side never send a notice twice", async () => {
  for (let i = 0; i < 20; i++) await notice(1, { account: `org_${i}` });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const { posted, post } = poster(async () => {
    await gate;
    return 200;
  });

  const runs = Promise.all([sendDue(T, post), sendDue(T, post)]);
  // Both have claimed what they will send before any answer comes.
  await new Promise((resolve) => setTimeout(resolve, 300));
  release();
  const [a, b] = await runs;

  assert.equal(a.sent + b.sent, 20);
  assert.equal(posted.length, 20);
  assert.equal(new Set(posted.map((p) => JSON.parse(p.body).account)).size, 20);
  assert.equal(await prisma.planNotice.count({ where: { sentAt: null } }), 0);
});

test("takes at most 50 notices a run", async () => {
  for (let i = 0; i < 55; i++) await notice(1, { account: `org_${i}` });
  const { post } = poster();
  assert.deepEqual(await sendDue(T, post), { sent: 50, failed: 0 });
  assert.deepEqual(await sendDue(T, post), { sent: 5, failed: 0 });
});

test("the wait is 1 minute, doubling, at most 1 hour", () => {
  assert.deepEqual([0, 1, 2, 5, 6, 30].map(retryWait), [MIN, 2 * MIN, 4 * MIN, 32 * MIN, HOUR, HOUR]);
});

async function listen(handler: Parameters<typeof createServer>[1]): Promise<{ server: Server; url: string }> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

test("postNotice sends the exact body with X-Inzite-Signature and answers the status", async (t) => {
  let got: { method?: string; type?: string; signature?: string; body: string } = { body: "" };
  const { server, url } = await listen((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      got = { method: req.method, type: req.headers["content-type"], signature: req.headers["x-inzite-signature"] as string, body };
      res.writeHead(202).end("ok");
    });
  });
  t.after(() => server.close());

  assert.equal(await postNotice(`${url}/notice`, '{"version":1}', "c2lnbmF0dXJl"), 202);
  assert.deepEqual(got, { method: "POST", type: "application/json", signature: "c2lnbmF0dXJl", body: '{"version":1}' });
});

test("postNotice never follows a redirect", async (t) => {
  let followed = false;
  const { server, url } = await listen((req, res) => {
    if (req.url === "/elsewhere") followed = true;
    res.writeHead(307, { Location: "/elsewhere" }).end();
  });
  t.after(() => server.close());

  await assert.rejects(postNotice(`${url}/notice`, "{}", "s"));
  assert.equal(followed, false);
});
