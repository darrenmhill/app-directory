import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";

import { middleware } from "../src/middleware";

const policy = (path: string) => middleware(new NextRequest(`https://apps.inzite.com${path}`)).headers.get("Referrer-Policy");

test("a secret page's address never goes to another site, but its own forms still say where they come from", () => {
  // With "no-referrer" a browser sends a form's Origin as "null", which the check on other sites refuses.
  for (const path of ["/partner/abc", "/Partner/abc/", "/apps/inziteaudio/key/abc"]) assert.equal(policy(path), "same-origin", path);
  assert.equal(policy("/audio"), "strict-origin-when-cross-origin");
});

test("a form from another site, or from nowhere, is refused", () => {
  const post = (origin: string) => middleware(new NextRequest("https://apps.inzite.com/api/partner/abc/payout", { method: "POST", headers: { origin, host: "apps.inzite.com" } })).status;
  assert.deepEqual(["https://apps.inzite.com", "https://evil.example", "null"].map(post), [200, 403, 403]);
});
