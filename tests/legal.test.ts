import assert from "node:assert/strict";
import { test } from "node:test";
import { apps, routes } from "../src/lib/apps";
import { downloadLink, hasAccepted, TERMS_DATE } from "../src/lib/apps/legal";

test("a download needs the terms of today, not none or old ones", () => {
  const site = "https://apps.inzite.com";
  assert.ok(hasAccepted(site + downloadLink("/audio")));
  assert.ok(downloadLink("").startsWith("/download?"));
  for (const rest of ["", "?accept=", "?accept=yes", "?accept=2020-01-01", `?other=${TERMS_DATE}`]) assert.equal(hasAccepted(`${site}/audio/download${rest}`), false, rest);
});

test("the terms and the privacy policy have an address", () => {
  const { rewrites } = routes({ ...apps.inziteaudio, host: undefined });
  for (const page of ["terms", "privacy"]) assert.ok(rewrites.some((r) => r.source === `/audio/${page}`), page);
});
