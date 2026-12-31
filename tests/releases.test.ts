import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, beforeEach, test } from "node:test";
import { addRelease, compareVersions, currentVersion, newestRelease, parseVersion, releaseFile } from "../src/lib/releases";
import { apps } from "../src/lib/apps";
import { prisma } from "../src/lib/prisma";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
beforeEach(() => prisma.release.deleteMany());
after(() => prisma.$disconnect());

const disk = new Uint8Array(Buffer.from("a disk image")), archive = Buffer.from("an archive\nof the app");
const hash = (d: Uint8Array) => createHash("sha256").update(d).digest("hex");
const manifest = (build: number, other = {}) =>
  Buffer.from(JSON.stringify({ app: "inziteaudio", version: `1.${build}.0`, build, sha256: hash(archive), size: archive.length, disk: hash(disk), minimumSystem: "14.2", notes: "Better", ...other })).toString("base64url") + ".c2ln";
const update = (text: string) => new Uint8Array(Buffer.concat([Buffer.from(text + "\n"), archive]));

test("a release is offered once it is published, the newest build first", async () => {
  // Uploaded with rising versions, but not in build order.
  for (const text of [manifest(10), manifest(9, { version: "1.11.0" }), manifest(11, { version: "1.12.0" })])
    assert.ok("id" in (await addRelease("inziteaudio", disk, update(text))));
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

test("only this app's stored versions that are written like 1.2.3 count", async () => {
  const stored = { size: 0, disk, archive: disk, manifest: "", notes: "" };
  await prisma.release.createMany({ data: [
    { ...stored, app: "inziteaudio", build: 1, version: "9.0" },
    { ...stored, app: "another", build: 2, version: "9.0.0" },
  ] });
  assert.ok("id" in (await add(3, "1.0.0")));
  assert.deepEqual(await add(4, "0.9.0"), { error: "Version 0.9.0 is not higher than 1.0.0." });
});
