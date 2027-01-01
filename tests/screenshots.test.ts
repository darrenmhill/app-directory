import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { licenceApps } from "../src/lib/apps";
import { isThere } from "../src/lib/screenshot-source";

test("every app has the pictures the home page shows", () => {
  for (const { slug } of licenceApps()) for (const file of ["icon.svg", "screenshot.jpg"]) assert.ok(existsSync(`public/apps/${slug}/${file}`), `${slug}/${file}`);
});

test("a page that isn't there is no subject for a picture", async () => {
  const answers = (status: number) => (async () => new Response(null, { status })) as typeof fetch;
  assert.equal(await isThere("https://example.com", answers(200)), true);
  for (const status of [404, 410, 500, 503]) assert.equal(await isThere("https://example.com", answers(status)), false);
  // Some refuse programs but not browsers.
  assert.equal(await isThere("https://example.com", answers(403)), true);
  assert.equal(await isThere("https://example.com", (async () => { throw new Error("offline"); }) as typeof fetch), false);
});
