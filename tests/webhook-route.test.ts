import assert from "node:assert/strict";
import { test } from "node:test";
import Stripe from "stripe";

import { POST } from "../src/app/api/stripe/webhook/route";
import { mailKey } from "../src/lib/payments/key-email";
import { receive } from "../src/lib/payments/receive";
import { handleEvent } from "../src/lib/payments/webhook";
import { fakeStripe } from "./fake-stripe";

const MB = 1024 * 1024;
const secret = "whsec_test";
const stripe = new Stripe("sk_test_x");
// Signatures are checked by the real SDK, as in production
const api = fakeStripe({ event: (raw, signature) => stripe.webhooks.constructEvent(raw, signature, secret) });

const payload = JSON.stringify({ id: "evt_1", type: "invoice.paid", data: { object: { id: "in_1", note: "café £" } } });
const sign = (body: string, key = secret) => stripe.webhooks.generateTestHeaderString({ payload: body, secret: key });
const post = (body: string, signature: string | null = sign(body), headers: Record<string, string> = {}) =>
  new Request("https://apps.inzite.com/api/stripe/webhook", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8", ...(signature === null ? {} : { "stripe-signature": signature }), ...headers },
    body,
  });

function recorder(failure?: Error) {
  const calls: unknown[][] = [];
  const handle: typeof handleEvent = async (...args) => {
    calls.push(args);
    if (failure) throw failure;
  };
  return { calls, handle };
}

const answer = async (response: Response) => [response.status, await response.json()];

test("a signed event is handled once", async () => {
  const { calls, handle } = recorder();
  assert.deepEqual(await answer(await receive(post(payload), api, handle)), [200, { received: true }]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], [JSON.parse(payload), api, mailKey]);
});

test("a missing, wrong or stale signature is refused", async () => {
  const { calls, handle } = recorder();
  const old = stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp: Math.floor(Date.now() / 1000) - 3600 });
  for (const request of [
    post(payload, null),
    post(payload, "nonsense"),
    post(payload, sign(payload, "whsec_other")),
    post(payload, sign(payload + " ")),
    post(payload, old),
  ]) {
    assert.equal((await receive(request, api, handle)).status, 400);
  }
  assert.equal(calls.length, 0);
});

test("a body over 1 MB is refused, whatever length it declares", async () => {
  const { calls, handle } = recorder();
  const big = "x".repeat(MB + 1);
  assert.equal((await receive(post(big), api, handle)).status, 413);
  assert.equal((await receive(post(big, sign(big), { "content-length": "10" }), api, handle)).status, 413);
  assert.equal(calls.length, 0);
});

test("a body of exactly 1 MB is taken", async () => {
  const { calls, handle } = recorder();
  const full = payload + " ".repeat(MB - Buffer.byteLength(payload));
  assert.equal((await receive(post(full), api, handle)).status, 200);
  assert.equal(calls.length, 1);
});

test("without Stripe keys there is nothing to receive with", async () => {
  const { calls, handle } = recorder();
  assert.equal((await receive(post(payload), null, handle)).status, 503);
  assert.equal(calls.length, 0);

  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  assert.equal((await POST(post(payload))).status, 503);
});

test("a failure asks Stripe to send the event again, logging no payload", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const { handle } = recorder(new Error("database is down"));
  const [status, body] = await answer(await receive(post(payload), api, handle));
  assert.equal(status, 500);
  assert.doesNotMatch(JSON.stringify(body), /database|evt_1/);
  assert.equal(log.mock.callCount(), 1);
  const logged = log.mock.calls[0].arguments.join(" ");
  assert.match(logged, /database is down/);
  assert.doesNotMatch(logged, /café/);
});
