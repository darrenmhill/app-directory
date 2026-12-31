import assert from "node:assert/strict";
import { test } from "node:test";
import { appOnHost, hostRewrites, shortPath } from "../src/lib/apps";

const at = "audio.inzite.com";

test("an app is known by its own address only", () => {
  assert.equal(appOnHost("AUDIO.inzite.com:443")?.slug, "inziteaudio");
  for (const host of ["audio.inzite.com.example.org", "localhost:3000", "", null]) assert.equal(appOnHost(host), undefined);
});

test("its pages are short there", () => {
  const there = hostRewrites().filter((r) => new RegExp(`^${r.has[0].value}$`).test(at));
  assert.deepEqual(there.map((r) => [r.source, r.destination]), [
    ["/", "/apps/inziteaudio"], ["/buy", "/apps/inziteaudio/buy"], ["/support", "/apps/inziteaudio/support"], ["/download", "/apps/inziteaudio/download"],
  ]);
  assert.ok(!new RegExp(`^${there[0].has[0].value}$`).test("audioxinzite.com"));
});

test("the long addresses, which the app opens, lead to them", () => {
  assert.equal(shortPath(at, "/apps/inziteaudio/buy"), "/buy");
  assert.equal(shortPath(at, "/apps/inziteaudio/"), "/");
  for (const path of ["/", "/buy", "/apps/inziteaudio/icon.svg", "/api/licence/check", "/admin/licences"]) assert.equal(shortPath(at, path), null);
  assert.equal(shortPath("localhost:3000", "/apps/inziteaudio"), null);
});
