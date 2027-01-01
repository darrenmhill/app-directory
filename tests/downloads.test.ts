import assert from "node:assert/strict";
import { after, beforeEach, mock, test } from "node:test";

import { GET } from "../src/app/api/admin/downloads/route";
import { GET as download } from "../src/app/apps/inziteaudio/download/route";
import { GET as update } from "../src/app/api/apps/[slug]/releases/[build]/route";
import { downloadLink } from "../src/lib/apps/legal";
import { countDownload, dayOf, downloadCounts } from "../src/lib/downloads";
import { prisma } from "../src/lib/prisma";
import { createSessionToken } from "../src/lib/session-token";
import { NextRequest } from "next/server";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.COOKIE_SECRET = "test-secret";

let cookie: string | undefined;
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "cookies", async () => ({ get: () => (cookie ? { value: cookie } : undefined) }));

// The download page asks which address it is on
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "headers", async () => new Headers({ host: "apps.inzite.com" }));

const empty = async () => void (await prisma.downloadDay.deleteMany(), await prisma.release.deleteMany());
beforeEach(async () => {
  cookie = undefined;
  await empty();
  await prisma.release.create({ data: { app: "inziteaudio", version: "1.0.5", build: 9, size: 1, disk: Buffer.from("d"), archive: Buffer.from("a"), manifest: "m", isPublished: true } });
});
after(async () => {
  await empty();
  await prisma.$disconnect();
});

const page = (init?: RequestInit, link = downloadLink("/audio")) => download(new Request(`https://apps.inzite.com${link}`, init));
const rows = async () => (await prisma.downloadDay.findMany({ orderBy: { kind: "asc" } })).map((r) => [r.app, r.version, r.day, r.kind, r.count]);

test("new downloads and the app's own updates are counted apart, by day and version", async () => {
  assert.equal((await page()).status, 200);
  assert.equal((await page()).status, 200);
  const answer = await update(new NextRequest("https://apps.inzite.com/api/apps/inziteaudio/releases/9"), { params: Promise.resolve({ slug: "inziteaudio", build: "9" }) });
  assert.equal(answer.status, 200);
  const today = dayOf(new Date());
  assert.deepEqual(await rows(), [["inziteaudio", "1.0.5", today, "new", 2], ["inziteaudio", "1.0.5", today, "update", 1]]);
});

test("only a whole download by a person counts: not a look, a continued one, a robot or unaccepted terms", async () => {
  await page({ method: "HEAD" });
  await page({ headers: { Range: "bytes=500-" } });
  await page({ headers: { "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" } });
  assert.equal((await page(undefined, "/audio/download")).status, 303);
  assert.deepEqual(await rows(), []);
  await page({ headers: { Range: "bytes=0-" } });
  assert.equal((await rows())[0][4], 1);
});

test("a download goes on when it can't be counted", async (t) => {
  t.mock.method(console, "error", () => {});
  await prisma.$executeRaw`ALTER TABLE "DownloadDay" RENAME TO "DownloadDayAway"`;
  try {
    assert.equal((await page()).status, 200);
  } finally {
    await prisma.$executeRaw`ALTER TABLE "DownloadDayAway" RENAME TO "DownloadDay"`;
  }
});

test("many at once are all counted", async () => {
  await Promise.all(Array.from({ length: 20 }, () => countDownload("inziteaudio", "1.0.5", "new")));
  assert.equal((await rows())[0][4], 20);
});

test("a day is a day in London", () => {
  assert.equal(dayOf(new Date("2027-07-01T23:30:00Z")), "2027-07-02");
  assert.equal(dayOf(new Date("2027-01-01T23:30:00Z")), "2027-01-01");
});

test("the counts are for today, 7 days, 30 days and always, with every one of the last 30 days", async () => {
  const now = new Date("2027-03-31T12:00:00Z");
  const add = (day: string, count: number, kind = "new", version = "1.0.5") => prisma.downloadDay.create({ data: { app: "inziteaudio", version, day, kind, count } });
  await add("2027-03-31", 1); await add("2027-03-25", 2); await add("2027-03-24", 4); await add("2027-03-02", 8); await add("2027-03-01", 16);
  await add("2027-03-31", 5, "update"); await add("2027-03-31", 3, "new", "1.0.4");
  await prisma.release.updateMany({ data: { downloads: 50 } });
  const [app, ...others] = await downloadCounts(now);
  assert.deepEqual(others, []);
  assert.deepEqual([app.app, app.new, app.update], ["inziteaudio", { today: 4, week: 6, month: 18, always: 34 }, { today: 5, week: 5, month: 5, always: 5 }]);
  assert.deepEqual([app.days.length, app.days[0], app.days[29]], [30, { day: "2027-03-02", new: 8, update: 0 }, { day: "2027-03-31", new: 4, update: 5 }]);
  assert.deepEqual(app.versions, [{ version: "1.0.5", new: 31, update: 5 }, { version: "1.0.4", new: 3, update: 0 }]);
  // Counted before there were days: the release's own total, less what the days hold.
  assert.equal(app.before, 11);
});

test("only the admin sees them", async () => {
  assert.equal((await GET()).status, 401);
  cookie = createSessionToken("test-secret", 60_000);
  const answer = await GET();
  assert.deepEqual([answer.status, (await answer.json())[0].app], [200, "inziteaudio"]);
});
