import assert from "node:assert/strict";
import { test } from "node:test";
import { onHost } from "../src/lib/apps";

test("an app's own address opens its pages, and nothing else moves", () => {
  const at = "audio.inzite.com";
  assert.deepEqual(onHost(at, "/"), { rewrite: "/apps/inziteaudio" });
  assert.deepEqual(onHost("AUDIO.inzite.com:443", "/buy"), { rewrite: "/apps/inziteaudio/buy" });
  assert.deepEqual(onHost(at, "/support/"), { rewrite: "/apps/inziteaudio/support" });
  assert.deepEqual(onHost(at, "/download"), { rewrite: "/apps/inziteaudio/download" });
  // The app itself opens the long ones.
  assert.deepEqual(onHost(at, "/apps/inziteaudio/buy"), { redirect: "/buy" });
  assert.deepEqual(onHost(at, "/apps/inziteaudio"), { redirect: "/" });
  for (const path of ["/apps/inziteaudio/icon.svg", "/api/licence/check", "/admin/licences", "/sitemap.xml", "/buyer"]) assert.equal(onHost(at, path), null);
  assert.equal(onHost("audio.inzite.com.example.org", "/"), null);
  assert.equal(onHost("localhost:3000", "/"), null);
  assert.equal(onHost(null, "/"), null);
});
