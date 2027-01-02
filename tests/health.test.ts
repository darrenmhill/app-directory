import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, test } from "node:test";
import { health } from "../src/lib/health";
import { publicKey, signingKey } from "../src/lib/licensing/pass";
import { prisma } from "../src/lib/prisma";
import { tooManyDownloads } from "../src/lib/releases";

after(() => prisma.$disconnect());

test("a missing, broken or wrong licence key is noticed", async () => {
  const good = randomBytes(32).toString("base64"), trusted = publicKey(signingKey(good));
  assert.deepEqual(await health(good, trusted), { ok: true, database: "ok", licences: "ok" });
  for (const [bad, word] of [["", "missing"], ["abc", "broken"], [randomBytes(32).toString("base64"), "not the one the apps trust"]] as const) {
    assert.deepEqual(await health(bad, trusted), { ok: false, database: "ok", licences: word });
  }
});

test("one visitor gets 30 files an hour, and looking without loading is free", () => {
  const ask = (ip: string, method = "GET") => tooManyDownloads(new Request("https://apps.inzite.com/x", { method, headers: { "x-real-ip": ip } }));
  for (let n = 0; n < 50; n++) assert.equal(ask("203.0.113.1", "HEAD"), null);
  for (let n = 0; n < 30; n++) assert.equal(ask("203.0.113.1"), null);
  assert.equal(ask("203.0.113.1")?.status, 429);
  assert.equal(ask("203.0.113.2"), null);
});
