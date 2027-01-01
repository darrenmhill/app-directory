import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

import { apps } from "../src/lib/apps";
import { firstPriceLine, priceLine, quote } from "../src/lib/payments/vat-quote";
import { fakeStripe } from "./fake-stripe";

// Answers are remembered for each app, so every test has its own.
let n = 0, app = apps.inziteaudio;
const now = 1_800_000_000_000, minutes = (m: number) => now + m * 60_000, hours = (h: number) => minutes(60 * h);
beforeEach(() => {
  app = { ...apps.inziteaudio, slug: `app-${++n}`, pricePence: 999 };
  mock.restoreAll();
  mock.method(console, "error", () => {});
});

test("VAT is added to the price", async () => {
  const q = await quote(app, "GB", fakeStripe(), now);
  assert.deepEqual(q, { kind: "vat", beforePence: 999, taxPence: 200, ratePercent: 20 });
  assert.equal(priceLine(q, 365), "£11.99 a year, including 20% VAT");
});

test("the other price lines", async () => {
  const api = fakeStripe({ tax: async () => ({ taxPence: 0, ratePercent: 0 }) });
  const none = await quote(app, "GB", api, now);
  assert.equal(none.kind, "none");
  assert.equal(priceLine(none, 365), "£9.99 a year. No VAT.");
  assert.equal(priceLine({ kind: "unknown", beforePence: 999 }, 365), "£9.99 a year. VAT is added at checkout.");
  assert.equal(priceLine({ kind: "other", beforePence: 999 }, 365), "£9.99 a year. Tax, if any, is shown at checkout.");
  assert.equal(priceLine({ kind: "vat", beforePence: 1000, taxPence: 55, ratePercent: 5.5 }, 365), "£10.55 a year, including 5.5% VAT");
  assert.equal(priceLine({ kind: "none", beforePence: 999 }, 30), "£9.99 for 30 days. No VAT.");
});

test("the lines for a first payment with a discount", () => {
  assert.equal(firstPriceLine({ kind: "vat", beforePence: 1349, taxPence: 270, ratePercent: 20 }, 365), "£16.19 for the first year, including 20% VAT");
  assert.equal(firstPriceLine({ kind: "none", beforePence: 1349 }, 365), "£13.49 for the first year. No VAT.");
  assert.equal(firstPriceLine({ kind: "none", beforePence: 1349 }, 30), "£13.49 for the first 30 days. No VAT.");
});

test("Stripe isn't asked about another country, or before it is set up", async () => {
  const api = fakeStripe();
  assert.deepEqual(await quote(app, "OTHER", api, now), { kind: "other", beforePence: 999 });
  assert.deepEqual(api.calls, []);
  assert.deepEqual(await quote(app, "GB", null, now), { kind: "unknown", beforePence: 999 });
});

test("a failure is remembered for 5 minutes", async () => {
  const api = fakeStripe({ tax: async () => { throw new Error("Stripe is down"); } });
  assert.equal((await quote(app, "GB", api, now)).kind, "unknown");
  assert.equal((await quote(app, "GB", api, minutes(4))).kind, "unknown");
  assert.equal(api.calls.length, 1);
  await quote(app, "GB", api, minutes(5));
  assert.equal(api.calls.length, 2);
});

test("an answer is remembered for 24 hours, for that country and price", async () => {
  const api = fakeStripe();
  await quote(app, "GB", api, now);
  await quote(app, "GB", api, hours(23));
  assert.equal(api.calls.length, 1);
  await quote(app, "GB", api, hours(24));
  assert.equal(api.calls.length, 2);
  await quote(app, "FR", api, hours(24));
  await quote({ ...app, pricePence: 1999 }, "GB", api, hours(24));
  assert.equal(api.calls.length, 4);
});

test("two pages at once ask Stripe once", async () => {
  const api = fakeStripe();
  const both = await Promise.all([quote(app, "GB", api, now), quote(app, "GB", api, now)]);
  assert.equal(both[1].kind, "vat");
  assert.equal(api.calls.length, 1);
});

test("a page waits 3 seconds for Stripe", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const api = fakeStripe({ tax: () => new Promise(() => {}) });
  let answer: string | undefined;
  const waiting = quote(app, "GB", api, now).then((q) => (answer = q.kind));
  t.mock.timers.tick(2999);
  await new Promise((done) => setImmediate(done));
  assert.equal(answer, undefined);
  t.mock.timers.tick(1);
  await waiting;
  assert.equal(answer, "unknown");
});
