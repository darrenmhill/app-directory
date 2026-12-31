import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, beforeEach, test } from "node:test";
import { addRelease, currentVersion, newestRelease, releaseFile } from "../src/lib/releases";
import { apps } from "../src/lib/apps";
import { prisma } from "../src/lib/prisma";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
beforeEach(() => prisma.release.deleteMany());
after(() => prisma.$disconnect());

const disk = new Uint8Array(Buffer.from("a disk image")), archive = Buffer.from("an archive\nof the app");
const hash = (d: Uint8Array) => createHash("sha256").update(d).digest("hex");
const manifest = (build: number, other = {}) =>
  Buffer.from(JSON.stringify({ app: "inziteaudio", version: `1.${build}`, build, sha256: hash(archive), size: archive.length, disk: hash(disk), minimumSystem: "14.2", notes: "Better", ...other })).toString("base64url") + ".c2ln";
const update = (text: string) => new Uint8Array(Buffer.concat([Buffer.from(text + "\n"), archive]));

test("a release is offered once it is published, the newest build first", async () => {
  for (const build of [10, 9, 11]) assert.ok("id" in (await addRelease("inziteaudio", disk, update(manifest(build)))));
  assert.equal(await newestRelease("inziteaudio"), null);
  assert.equal((await releaseFile("inziteaudio")).status, 404);
  await prisma.release.updateMany({ where: { build: { lt: 11 } }, data: { isPublished: true } });
  const newest = await newestRelease("inziteaudio");
  assert.equal(newest?.manifest, manifest(10));
  assert.ok(!("disk" in newest!) && !("archive" in newest!));
  const answer = await releaseFile("inziteaudio");
  assert.deepEqual(new Uint8Array(await answer.arrayBuffer()), disk);
  assert.match(answer.headers.get("content-disposition")!, /InziteAudio-1\.10\.dmg/);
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
  assert.equal(await currentVersion(apps.inziteaudio), "1.11");
});
