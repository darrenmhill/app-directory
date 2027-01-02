import assert from "node:assert/strict";
import { test } from "node:test";
import { appOnHost, apps, appUrl, codeLinks, routes } from "../src/lib/apps";

const app = apps.inziteaudio, moved = { ...app, host: "audio.inzite.com" };

test("until an app has its own address its pages are under its path", () => {
  const { rewrites, redirects } = routes({ ...app, host: undefined });
  assert.ok(rewrites.some((r) => r.source === "/audio" && r.destination === "/apps/inziteaudio"));
  assert.ok(rewrites.some((r) => r.source === "/audio/karaoke" && r.destination === "/apps/inziteaudio/karaoke"));
  assert.ok(rewrites.some((r) => r.source === "/audio/buy/thanks" && r.destination === "/apps/inziteaudio/buy/thanks"));
  // The app itself opens the long ones. Files such as the logo stay where they are.
  assert.ok(redirects.some((r) => r.source === "/apps/inziteaudio/buy" && r.destination === "/audio/buy" && !r.permanent));
  assert.ok(rewrites.some((r) => r.source === "/audio/key/:token" && r.destination === "/apps/inziteaudio/key/:token"));
  assert.ok(redirects.some((r) => r.source === "/apps/inziteaudio/key/:token" && r.destination === "/audio/key/:token"));
  assert.ok([...rewrites, ...redirects].every((r) => !r.source.replace("/:token", "").includes(":")));
  assert.equal(appUrl({ ...app, host: undefined }), "https://apps.inzite.com/audio");
});

test("once it has one, everything leads there", () => {
  const { rewrites, redirects } = routes(moved);
  const here = (r: { has?: { value: string }[] }) => r.has?.some((h) => new RegExp(`^${h.value}$`).test("audio.inzite.com"));
  assert.ok(rewrites.every(here) && rewrites.some((r) => r.source === "/karaoke" && r.destination === "/apps/inziteaudio/karaoke"));
  assert.ok(redirects.some((r) => here(r) && r.source === "/apps/inziteaudio/buy" && r.destination === "/buy"));
  assert.ok(rewrites.some((r) => r.source === "/key/:token" && r.destination === "/apps/inziteaudio/key/:token"));
  assert.ok(redirects.some((r) => r.missing && r.source === "/audio/key/:token" && r.destination === "https://audio.inzite.com/key/:token"));
  for (const source of ["/audio", "/apps/inziteaudio"]) assert.ok(redirects.some((r) => r.missing && r.source === source && r.destination === "https://audio.inzite.com/" && r.permanent));
  assert.ok(!new RegExp(`^${rewrites[0].has![0].value}$`).test("audioxinzite.com"));
  assert.equal(appUrl(moved), "https://audio.inzite.com");
});

test("an app is known by its own address only", () => {
  assert.equal(appOnHost("AUDIO.inzite.com:443", [moved])?.slug, "inziteaudio");
  for (const host of ["audio.inzite.com.example.org", "localhost:3000", "", null]) assert.equal(appOnHost(host, [moved]), undefined);
});

test("a code can be given out with either landing page, or straight to the price", () => {
  assert.deepEqual(codeLinks(moved, "RICHIE"), [
    ["432 Hz page", "https://audio.inzite.com/?code=RICHIE"],
    ["Karaoke page", "https://audio.inzite.com/karaoke?code=RICHIE"],
    ["Buy page", "https://audio.inzite.com/buy?code=RICHIE#buy"],
  ]);
  assert.equal(codeLinks({ ...app, host: undefined }, "A B")[0][1], "https://apps.inzite.com/audio?code=A%20B");
});
