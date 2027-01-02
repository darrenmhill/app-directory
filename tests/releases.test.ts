import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { after, beforeEach, mock, test } from "node:test";
import { NextRequest } from "next/server";
import { PATCH } from "../src/app/api/admin/releases/[id]/route";
import { GET as list, POST as upload } from "../src/app/api/admin/releases/route";
import { POST as clean } from "../src/app/api/admin/releases/clean/route";
import { GET as missing } from "../src/app/api/admin/releases/missing/route";
import { GET as updateInfo } from "../src/app/api/apps/[slug]/update/route";
import { addRelease, compareVersions, currentVersion, newestRelease, parseVersion, releaseFile } from "../src/lib/releases";
import { apps } from "../src/lib/apps";
import { prisma } from "../src/lib/prisma";
import { createSessionToken } from "../src/lib/session-token";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
process.env.COOKIE_SECRET = "test-secret";

// There is no request here, so the cookie that verifyAdmin reads is made by hand
let cookie: string | undefined;
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "cookies", async () => ({ get: () => (cookie ? { value: cookie } : undefined) }));
const signIn = () => (cookie = createSessionToken("test-secret", 60_000));

beforeEach(async () => {
  cookie = undefined;
  await prisma.release.deleteMany();
});
after(() => prisma.$disconnect());

const disk = new Uint8Array(Buffer.from("a disk image")), archive = Buffer.from("an archive\nof the app");
const hash = (d: Uint8Array) => createHash("sha256").update(d).digest("hex");
// The real key is only on the Mac that makes releases.
const keys = generateKeyPairSync("ed25519");
apps.inziteaudio.updateKey = Buffer.from(keys.publicKey.export({ format: "jwk" }).x!, "base64url").toString("base64");
const signed = (contents: string, key = keys.privateKey) => `${contents}.${sign(null, Buffer.from(contents), key).toString("base64url")}`;
const manifest = (build: number, other = {}, key = keys.privateKey) =>
  signed(Buffer.from(JSON.stringify({ app: "inziteaudio", version: `1.${build}.0`, build, sha256: hash(archive), size: archive.length, disk: hash(disk), minimumSystem: "14.2", notes: "Better", ...other })).toString("base64url"), key);
const update = (text: string) => new Uint8Array(Buffer.concat([Buffer.from(text + "\n"), archive]));

test("a release is offered once it is published, the newest build first", async () => {
  for (const build of [9, 10, 11]) assert.ok("id" in (await addRelease("inziteaudio", disk, update(manifest(build)))));
  assert.equal(await newestRelease("inziteaudio"), null);
  assert.equal((await releaseFile("inziteaudio")).status, 404);
  await prisma.release.updateMany({ where: { build: { lt: 11 } }, data: { isPublished: true } });
  const newest = await newestRelease("inziteaudio");
  assert.equal(newest?.manifest, manifest(10));
  assert.ok(!("disk" in newest!) && !("archive" in newest!));
  const answer = await releaseFile("inziteaudio");
  assert.deepEqual(new Uint8Array(await answer.arrayBuffer()), disk);
  assert.match(answer.headers.get("content-disposition")!, /InziteAudio-1\.10\.0\.dmg/);
  assert.deepEqual(Buffer.from(await (await releaseFile("inziteaudio", 9)).arrayBuffer()), archive);
  assert.equal((await releaseFile("inziteaudio", 11)).status, 404);
  assert.equal(await newestRelease("another"), null);
});

test("files that don't belong together are refused", async () => {
  for (const [text, words] of [[manifest(1, { size: 3 }), /belong/], [manifest(1, { sha256: "0" }), /belong/], [manifest(1, { disk: "0" }), /belong/], [manifest(1, { app: "another" }), /another/], ["nonsense", /release\.sh/], ["e30.x", /release\.sh/]] as const) {
    const answer = await addRelease("inziteaudio", disk, update(text));
    assert.ok("error" in answer && words.test(answer.error), text);
  }
  await addRelease("inziteaudio", disk, update(manifest(1)));
  assert.ok("error" in (await addRelease("inziteaudio", disk, update(manifest(1)))));
});

test("the version people get now is the newest published release's, or the listed one", async () => {
  assert.equal(await currentVersion(apps.inziteaudio), apps.inziteaudio.version);
  for (const build of [10, 11, 12]) assert.ok("id" in (await addRelease("inziteaudio", disk, update(manifest(build)))));
  await prisma.release.updateMany({ where: { build: { lt: 12 } }, data: { isPublished: true } });
  assert.equal(await currentVersion(apps.inziteaudio), "1.11.0");
});

const add = (build: number, version: string) => addRelease("inziteaudio", disk, update(manifest(build, { version })));

test("a version is three whole numbers, compared as numbers", () => {
  assert.deepEqual(parseVersion("1.2.3"), [1, 2, 3]);
  assert.deepEqual(parseVersion("0.10.0"), [0, 10, 0]);
  for (const bad of ["1.2", "01.2.3", "1.2.3-beta", "v1.2.3", "1.2.3.4", "1.2.3\n"]) assert.equal(parseVersion(bad), null, bad);
  assert.ok(compareVersions("1.10.0", "1.9.0") > 0);
  assert.ok(compareVersions("1.9.9", "2.0.0") < 0);
  assert.ok(compareVersions("1.2.3", "1.2.4") < 0);
  assert.equal(compareVersions("1.2.3", "1.2.3"), 0);
});

test("a version not written like 1.2.3 is refused", async () => {
  assert.deepEqual(await add(1, "1.2"), { error: "The version must be like 1.2.3." });
  assert.equal(await prisma.release.count(), 0);
});

test("each version must be higher than every one uploaded, published or not", async () => {
  assert.ok("id" in (await add(1, "1.3.0")));
  assert.deepEqual(await add(2, "1.2.9"), { error: "Version 1.2.9 is not higher than 1.3.0." });
  assert.deepEqual(await add(2, "1.3.0"), { error: "Version 1.3.0 is not higher than 1.3.0." });
  assert.deepEqual(await add(1, "1.4.0"), { error: "Build 1 is here already." });
  assert.ok("id" in (await add(2, "1.10.0")));
  assert.deepEqual(await add(3, "1.9.0"), { error: "Version 1.9.0 is not higher than 1.10.0." });
});

test("each build must be higher than every one uploaded for the app, published or not", async () => {
  await prisma.release.create({ data: { app: "another", build: 50, version: "1.0.0", size: 0, disk, archive: disk, manifest: "", notes: "" } });
  assert.ok("id" in (await add(10, "1.0.0")));
  assert.deepEqual(await add(9, "1.1.0"), { error: "Build 9 is not higher than 10." });
  assert.equal(await prisma.release.count({ where: { app: "inziteaudio" } }), 1);
  assert.ok("id" in (await add(11, "1.1.0")));
});

test("only this app's stored versions that are written like 1.2.3 count", async () => {
  const stored = { size: 0, disk, archive: disk, manifest: "", notes: "" };
  await prisma.release.createMany({ data: [
    { ...stored, app: "inziteaudio", build: 1, version: "9.0" },
    { ...stored, app: "another", build: 2, version: "9.0.0" },
  ] });
  assert.ok("id" in (await add(3, "1.0.0")));
  assert.deepEqual(await add(4, "0.9.0"), { error: "Version 0.9.0 is not higher than 1.0.0." });
});

const patch = async (id: string, body: unknown) => {
  const response = await PATCH(new NextRequest(`https://apps.inzite.com/api/admin/releases/${id}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  return [response.status, await response.json()];
};
const added = async (build: number) => {
  const answer = await add(build, `1.${build}.0`);
  assert.ok("id" in answer);
  return answer.id;
};
const stored = (id: string) => prisma.release.findUniqueOrThrow({ where: { id }, select: { customNotes: true, isPublished: true } });
const offered = async () => {
  const response = await updateInfo(new NextRequest("https://apps.inzite.com/api/apps/inziteaudio/update"), { params: Promise.resolve({ slug: "inziteaudio" }) });
  assert.equal(response.headers.get("cache-control"), "no-store");
  return response.json();
};

test("the admin's own notes are saved trimmed, and can be emptied again", async () => {
  const id = await added(1);
  assert.equal((await stored(id)).customNotes, "");
  signIn();
  assert.deepEqual(await patch(id, { customNotes: "  A new mixer.\nAnd more.\n " }), [200, { ok: true }]);
  assert.equal((await stored(id)).customNotes, "A new mixer.\nAnd more.");
  assert.equal((await (await list()).json())[0].customNotes, "A new mixer.\nAnd more.");
  assert.deepEqual(await patch(id, { customNotes: "   " }), [200, { ok: true }]);
  assert.equal((await stored(id)).customNotes, "");
  assert.deepEqual(await patch("missing", { customNotes: "x" }), [404, { error: "Not found" }]);
});

test("notes may have 1,000 characters after trimming, and no more", async () => {
  const id = await added(1);
  signIn();
  assert.deepEqual(await patch(id, { customNotes: ` ${"a".repeat(1000)} ` }), [200, { ok: true }]);
  assert.deepEqual(await patch(id, { customNotes: "b".repeat(1001) }), [400, { error: "Notes can have at most 1,000 characters." }]);
  assert.equal((await stored(id)).customNotes, "a".repeat(1000));
});

test("a change is either publishing or notes, and nothing else", async () => {
  const id = await added(1);
  signIn();
  for (const body of [{}, { isPublished: true, customNotes: "x" }, { customNotes: 1 }, { notes: "x" }, { customNotes: "x", build: 2 }, null])
    assert.deepEqual(await patch(id, body), [400, { error: "Validation failed" }], JSON.stringify(body));
  assert.deepEqual(await stored(id), { customNotes: "", isPublished: false });
  assert.deepEqual(await patch(id, { isPublished: true }), [200, { ok: true }]);
  assert.equal((await stored(id)).isPublished, true);
});

test("only the admin can change the notes", async () => {
  const id = await added(1);
  assert.deepEqual(await patch(id, { customNotes: "x" }), [401, { error: "Unauthorized" }]);
  assert.equal((await stored(id)).customNotes, "");
});

test("the update answer has the newest published release's manifest, build and own notes", async () => {
  const older = await added(1), newer = await added(2), unpublished = await added(3);
  assert.deepEqual(await offered(), { manifest: null, build: null, notes: null, needsLicence: false });
  signIn();
  await patch(older, { customNotes: "Older" });
  await patch(unpublished, { customNotes: "Not out" });
  await patch(older, { isPublished: true });
  await patch(newer, { isPublished: true });
  assert.deepEqual(await offered(), { manifest: manifest(2, { version: "1.2.0" }), build: 2, notes: null, needsLicence: false });
  await patch(newer, { customNotes: "A new mixer." });
  assert.deepEqual(await offered(), { manifest: manifest(2, { version: "1.2.0" }), build: 2, notes: "A new mixer.", needsLicence: false });
});

test("only what was signed on the Mac that makes releases is taken", async () => {
  const [contents] = manifest(1).split("."), stranger = generateKeyPairSync("ed25519").privateKey;
  for (const text of [`${contents}.c2ln`, `${contents}.`, manifest(1, {}, stranger), `${contents}.${manifest(2).split(".")[1]}`]) {
    const answer = await addRelease("inziteaudio", disk, update(text));
    assert.ok("error" in answer && /signed/.test(answer.error), text);
  }
});

test("asking only for a download's details sends no file, and many at once read it once", async () => {
  await addRelease("inziteaudio", disk, update(manifest(1)));
  await prisma.release.updateMany({ data: { isPublished: true } });
  const head = await releaseFile("inziteaudio", undefined, new Request("https://a.example/", { method: "HEAD" }));
  assert.equal(head.headers.get("content-length"), String(disk.length));
  assert.equal((await head.arrayBuffer()).byteLength, 0);
  const read = async () => new Uint8Array(await (await releaseFile("inziteaudio")).arrayBuffer());
  for (const got of await Promise.all(Array.from({ length: 20 }, read))) assert.deepEqual(got, disk);
  // It isn't read again, so what is in the database by now doesn't show.
  await prisma.release.updateMany({ data: { disk: new Uint8Array(3) } });
  assert.deepEqual(await read(), disk);
  await prisma.release.updateMany({ data: { isPublished: false } });
  assert.equal((await releaseFile("inziteaudio")).status, 404);
});

test("another website can't upload through the admin's browser", async () => {
  signIn();
  const send = (origin: string) => upload(new NextRequest("https://apps.inzite.com/api/admin/releases", { method: "POST", headers: { origin, host: "apps.inzite.com" }, body: new FormData() }));
  assert.deepEqual([(await send("https://evil.example")).status, (await send("null")).status, (await send("https://apps.inzite.com")).status], [403, 403, 400]);
});

test("old versions can be removed, but never one that someone is still given", async () => {
  // 105 is the last one that older copies get without a licence. 120 is out, 130 a beta, and 140 only uploaded.
  for (const build of [90, 105, 110, 115, 120, 125, 130, 140]) assert.ok("id" in (await addRelease("inziteaudio", disk, update(manifest(build)))));
  await prisma.release.updateMany({ where: { build: { in: [90, 105, 110, 120] } }, data: { isPublished: true } });
  await prisma.release.updateMany({ where: { build: { in: [115, 125, 130] } }, data: { isBeta: true } });
  const ask = () => clean(new NextRequest("https://apps.inzite.com/api/admin/releases/clean", { method: "POST", body: JSON.stringify({ app: "inziteaudio" }) }));
  assert.equal((await ask()).status, 401);
  assert.equal(await prisma.release.count(), 8);
  signIn();
  const shown: { build: number; isOld: boolean; bytes: number }[] = await (await list()).json();
  assert.deepEqual(shown.filter((r) => r.isOld).map((r) => r.build), [125, 115, 110, 90]);
  assert.equal(shown[0].bytes, disk.length + archive.length);
  assert.deepEqual(await (await ask()).json(), { removed: 4 });
  assert.deepEqual((await prisma.release.findMany({ orderBy: { build: "asc" }, select: { build: true } })).map((r) => r.build), [105, 120, 130, 140]);
  assert.deepEqual(await (await ask()).json(), { removed: 0 });
});

test("without a published version nothing but older betas is old", async () => {
  for (const build of [110, 115, 120]) await addRelease("inziteaudio", disk, update(manifest(build)));
  await prisma.release.updateMany({ where: { build: { gt: 110 } }, data: { isBeta: true } });
  signIn();
  const shown: { build: number; isOld: boolean }[] = await (await list()).json();
  assert.deepEqual(shown.filter((r) => r.isOld).map((r) => r.build), [115]);
});

test("the admin is warned while an app has nothing to download", async () => {
  assert.equal((await missing()).status, 401);
  signIn();
  const names = async () => ((await (await missing()).json()) as { slug: string }[]).map((a) => a.slug);
  assert.ok((await names()).includes("inziteaudio"));
  await addRelease("inziteaudio", disk, update(manifest(110)));
  await prisma.release.updateMany({ data: { isBeta: true } });
  assert.ok((await names()).includes("inziteaudio"), "a beta is no download for everyone");
  await prisma.release.updateMany({ data: { isBeta: false, isPublished: true } });
  assert.ok(!(await names()).includes("inziteaudio"));
});
