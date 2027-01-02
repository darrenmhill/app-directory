import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, mock, test } from "node:test";
import { NextRequest } from "next/server";
import { GET as detailsOf } from "../src/app/api/admin/support/[id]/details/route";
import { GET as list } from "../src/app/api/admin/support/route";
import { POST } from "../src/app/api/licence/report/route";
import { apps } from "../src/lib/apps";
import { check } from "../src/lib/licensing";
import { prisma } from "../src/lib/prisma";
import { DETAILS_DAYS, saveReport } from "../src/lib/problem-reports";
import { createSessionToken } from "../src/lib/session-token";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.COOKIE_SECRET = "test-secret";
process.env.LICENCE_PRIVATE_KEY = randomBytes(32).toString("base64");
let cookie: string | undefined;
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "cookies", async () => ({ get: () => (cookie ? { value: cookie } : undefined) }));

const app = apps.inziteaudio;
let visitor = 0;
beforeEach(async () => {
  cookie = undefined;
  await prisma.message.deleteMany();
  await prisma.trial.deleteMany();
});
after(() => prisma.$disconnect());

async function proof() {
  const answer = await check({ app, device: "b".repeat(64), nonce: "n" });
  assert.ok(answer && "pass" in answer);
  return answer.pass;
}
const send = (body: object, pass?: string, from = `10.9.0.${++visitor}`) =>
  POST(new NextRequest("https://apps.inzite.com/api/licence/report", { method: "POST", headers: { "content-type": "application/json", "x-real-ip": from, ...(pass ? { authorization: `Bearer ${pass}` } : {}) }, body: JSON.stringify({ app: app.slug, text: "The words are late", appVersion: "1.0.32", system: "Mac15,3, macOS 27.3", ...body }) }));
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const request = new NextRequest("https://apps.inzite.com/x");

test("a report from the app is kept with its details, which only the admin can load", async () => {
  assert.equal((await send({ details: "lag 0.2\0\n", email: "a@example.com" }, await proof())).status, 200);
  const m = await prisma.message.findFirstOrThrow();
  assert.deepEqual([m.kind, m.text, m.email, m.appVersion], ["problem", "The words are late", "a@example.com", "1.0.32"]);
  assert.equal((await detailsOf(request, params(m.id))).status, 401);
  cookie = createSessionToken("test-secret", 60_000);
  const file = await detailsOf(request, params(m.id));
  assert.equal(await file.text(), "lag 0.2\n");
  assert.match(file.headers.get("content-disposition")!, /^attachment; filename="report-[\d-]+T\d{4}\.txt"$/);
  assert.deepEqual((await (await list(request)).json()).map((x: { details: unknown }) => x.details), [{ size: 8 }]);
});

test("without a running trial or licence nothing is kept", async () => {
  assert.equal((await send({})).status, 403);
  const pass = await proof();
  await prisma.trial.updateMany({ data: { endsAt: new Date(0) } });
  assert.equal((await send({}, pass)).status, 403);
  assert.equal(await prisma.message.count(), 0);
});

test("too much, too often and nonsense are refused", async () => {
  const pass = await proof();
  assert.equal((await send({ details: "x".repeat(1_000_001) }, pass)).status, 400);
  assert.equal((await send({ text: " " }, pass)).status, 400);
  assert.equal((await send({ app: "other" }, pass)).status, 400);
  for (let i = 0; i < 5; i++) assert.equal((await send({}, pass, "10.8.0.1")).status, 200);
  assert.equal((await send({}, pass, "10.8.0.1")).status, 429);
});

test("the details go after 90 days and with their message; the message stays", async () => {
  const report = { app: app.slug, email: "", text: "Old one", appVersion: "", system: "", details: "figures" };
  await saveReport(report, new Date(Date.now() - (DETAILS_DAYS + 1) * 86_400_000));
  await saveReport({ ...report, text: "New one" });
  assert.equal(await prisma.message.count(), 2);
  assert.equal(await prisma.messageDetails.count(), 1);
  await prisma.message.deleteMany({ where: { text: "New one" } });
  assert.equal(await prisma.messageDetails.count(), 0);
});
