import assert from "node:assert/strict";
import { after, beforeEach, mock, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";

import { DELETE, GET } from "../src/app/api/admin/downloaders/route";
import { POST } from "../src/app/api/apps/[slug]/downloaders/route";
import AudioPrivacyPage from "../src/app/apps/inziteaudio/privacy/page";
import { addDownloader, downloaders, KEEP_DAYS } from "../src/lib/downloaders";
import { prisma } from "../src/lib/prisma";
import { createSessionToken } from "../src/lib/session-token";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.COOKIE_SECRET = "test-secret";

let cookie: string | undefined;
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "cookies", async () => ({ get: () => (cookie ? { value: cookie } : undefined) }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "headers", async () => new Headers({ host: "apps.inzite.com" }));

beforeEach(async () => {
  cookie = undefined;
  await prisma.downloader.deleteMany();
});
after(async () => {
  await prisma.downloader.deleteMany();
  await prisma.$disconnect();
});

let visitor = 0;
const send = (body: unknown, { ip = `10.0.0.${++visitor}`, slug = "inziteaudio" } = {}) =>
  POST(new Request("https://apps.inzite.com/x", { method: "POST", headers: { "content-type": "application/json", "x-real-ip": ip }, body: JSON.stringify(body) }), { params: Promise.resolve({ slug }) });
const rows = async () => (await prisma.downloader.findMany({ orderBy: { createdAt: "asc" } })).map((d) => [d.app, d.name, d.email, !!d.newsSince]);

test("a name and an email are kept, each as it was given, and news only if asked for", async () => {
  assert.equal((await send({ name: " Ann Lee ", email: " Ann@Example.com ", wantsNews: true })).status, 200);
  assert.equal((await send({ name: "", email: "bo@example.com" })).status, 200);
  assert.equal((await send({ name: "Cy", email: "", wantsNews: true })).status, 200);
  assert.deepEqual(await rows(), [["inziteaudio", "Ann Lee", "ann@example.com", true], ["inziteaudio", "", "bo@example.com", false], ["inziteaudio", "Cy", null, false]]);
});

test("nothing is kept when nothing was given, or by a robot", async () => {
  assert.equal((await send({ name: " ", email: "" })).status, 200);
  assert.equal((await send({ name: "Bot", email: "bot@example.com", website: "https://spam.example" })).status, 200);
  assert.deepEqual(await rows(), []);
});

test("what isn't a name or an address is refused", async () => {
  for (const bad of [{ email: "nobody" }, { name: "x".repeat(101) }, { name: "two\nlines" }, { email: 5 }, null]) assert.equal((await send(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await send({ name: "Ann" }, { slug: "nothing" })).status, 404);
  assert.equal((await send({ name: "Ann" }, { slug: "pecc" })).status, 404, "nothing to download");
  assert.deepEqual(await rows(), []);
});

test("the same address is one person, whose name and wish for news stay", async () => {
  await send({ name: "Ann", email: "ann@example.com", wantsNews: true });
  await send({ name: "", email: "ANN@example.com" });
  assert.deepEqual(await rows(), [["inziteaudio", "Ann", "ann@example.com", true]]);
});

test("one visitor can't fill the list", async () => {
  const answers = [];
  for (let i = 0; i < 7; i++) answers.push((await send({ email: `p${i}@example.com` }, { ip: "10.9.9.9" })).status);
  assert.deepEqual(answers, [200, 200, 200, 200, 200, 429, 429]);
});

test("they are deleted after as long as the privacy policy says", async () => {
  const now = new Date(), old = new Date(now.getTime() - (KEEP_DAYS + 1) * 86_400_000);
  await addDownloader("inziteaudio", { name: "Old", email: "old@example.com", wantsNews: false }, old);
  await addDownloader("inziteaudio", { name: "New", email: "new@example.com", wantsNews: false }, now);
  assert.equal(await prisma.downloader.count(), 1, "a new one clears out the old");
  await prisma.downloader.updateMany({ data: { createdAt: old } });
  assert.deepEqual(await downloaders(now), []);
  assert.equal(await prisma.downloader.count(), 0);
  const text = renderToStaticMarkup(await AudioPrivacyPage()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(text, /name or email address when you download/);
  assert.match(text, /two years/);
  assert.equal(KEEP_DAYS, 730);
  assert.doesNotMatch(text, /but not who made them/);
});

test("only the admin sees them, and can delete one", async () => {
  await send({ name: "Ann", email: "ann@example.com" });
  const { id } = await prisma.downloader.findFirstOrThrow();
  const remove = () => DELETE(new NextRequest("https://apps.inzite.com/api/admin/downloaders", { method: "DELETE", body: JSON.stringify({ id }) }));
  assert.equal((await GET()).status, 401);
  assert.equal((await remove()).status, 401);
  cookie = createSessionToken("test-secret", 60_000);
  const list = await (await GET()).json();
  assert.deepEqual(list.map((d: { name: string; email: string; wantsNews: boolean }) => [d.name, d.email, d.wantsNews]), [["Ann", "ann@example.com", false]]);
  assert.equal((await remove()).status, 200);
  assert.deepEqual(await rows(), []);
});
