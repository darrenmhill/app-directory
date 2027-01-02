import assert from "node:assert/strict";
import { after, beforeEach, mock, test } from "node:test";

import { refreshPayee, startPayoutSetup } from "../src/lib/payments/payout-setup";
import type { PayeeDetails } from "../src/lib/payments/stripe";
import { payeeFormParams, payeeParams } from "../src/lib/payments/stripe";
import { prisma } from "../src/lib/prisma";
import { SlidingLimit } from "../src/lib/sliding-limit";
import { fakeStripe } from "./fake-stripe";

// These empty the tables, so never where real customers are.
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");

const token = "t".repeat(43), page = `https://audio.inzite.com/partner/${token}`;
let id = "";
beforeEach(async () => {
  mock.restoreAll();
  mock.method(console, "error", () => {});
  await prisma.payment.deleteMany();
  await prisma.partner.deleteMany();
  ({ id } = await prisma.partner.create({ data: { name: "The Pod", code: "POD", discountPercent: 10, sharePercent: 20, pageToken: token } }));
});
after(() => prisma.$disconnect());

const details = { email: " pod@example.com ", country: "GB", kind: "company" };
const send = (api: ReturnType<typeof fakeStripe> | null, fields: Record<string, string> = details, to = token, limit = new SlidingLimit(10, 1000)) =>
  startPayoutSetup(new Request("https://x/", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() }), to, api, limit);
const went = (r: Response) => [r.status, r.headers.get("location")];
const kept = () => prisma.partner.findUniqueOrThrow({ where: { id } });

test("a partner goes to Stripe's form, and only the account's id is kept", async () => {
  const made: PayeeDetails[] = [], forms: string[][] = [];
  const api = fakeStripe({ newPayee: async (d) => (made.push(d), "acct_1"), payeeForm: async (...a) => (forms.push(a), "https://connect.stripe.com/setup/1") });
  assert.deepEqual(went(await send(api)), [303, "https://connect.stripe.com/setup/1"]);
  assert.deepEqual(made, [{ partnerId: id, name: "The Pod", email: "pod@example.com", country: "GB", isCompany: true }]);
  assert.deepEqual(forms, [["acct_1", page]]);
  assert.equal((await kept()).stripePayeeId, "acct_1");
  assert.doesNotMatch(JSON.stringify(await kept()), /example\.com/);
});

test("coming back continues with the same account, and needs no details", async () => {
  await send(fakeStripe());
  const api = fakeStripe();
  assert.equal((await send(api, {})).status, 303);
  assert.deepEqual(api.calls, ["isPayeeReady", "payeeForm"]);
});

test("wrong details go back to the page", async () => {
  const api = fakeStripe();
  for (const wrong of [{ email: "no" }, { country: "XX" }, { country: "OTHER" }, { kind: "" }]) {
    assert.deepEqual(went(await send(api, { ...details, ...wrong })), [303, `${page}?payout=details`], JSON.stringify(wrong));
  }
  assert.deepEqual(api.calls, []);
});

test("once Stripe can pay them, whoever has the address can't change where the money goes", async () => {
  await prisma.partner.update({ where: { id }, data: { stripePayeeId: "acct_1", isPayeeReady: true } });
  const api = fakeStripe();
  assert.deepEqual(went(await send(api)), [303, page]);
  assert.deepEqual(api.calls, []);
  // Also when the site hadn't noticed yet.
  await prisma.partner.update({ where: { id }, data: { isPayeeReady: false } });
  const ready = fakeStripe({ isPayeeReady: async () => true });
  assert.deepEqual(went(await send(ready)), [303, page]);
  assert.deepEqual(ready.calls, ["isPayeeReady"]);
});

test("an unknown address, no Stripe, a failure and too many tries", async () => {
  const api = fakeStripe();
  assert.equal((await send(api, details, "x".repeat(43))).status, 404);
  assert.deepEqual(went(await send(null)), [303, `${page}?payout=unavailable`]);
  const broken = fakeStripe({ newPayee: async () => { throw new Error("no permission"); } });
  assert.deepEqual(went(await send(broken)), [303, `${page}?payout=unavailable`]);
  assert.equal((await kept()).stripePayeeId, null);
  const one = new SlidingLimit(1, 60_000);
  await send(api, details, token, one);
  assert.deepEqual(went(await send(api, details, token, one)), [303, `${page}?payout=busy`]);
});

test("the page learns when Stripe is ready, and doesn't ask again", async () => {
  await prisma.partner.update({ where: { id }, data: { stripePayeeId: "acct_1" } });
  assert.equal(await refreshPayee(await kept(), fakeStripe()), "started");
  assert.equal(await refreshPayee(await kept(), fakeStripe({ isPayeeReady: async () => { throw new Error("down"); } })), "started");
  assert.equal(await refreshPayee(await kept(), fakeStripe({ isPayeeReady: async () => true })), "ready");
  const api = fakeStripe();
  assert.equal(await refreshPayee(await kept(), api), "ready");
  assert.deepEqual(api.calls, []);
  await prisma.partner.update({ where: { id }, data: { stripePayeeId: null, isPayeeReady: false } });
  assert.equal(await refreshPayee(await kept(), api), "none");
});

test("Stripe is asked for the bank transfer that suits the country", () => {
  const ask = (country: string, isCompany: boolean) => payeeParams({ partnerId: "p1", name: "The Pod", email: "a@example.com", country, isCompany });
  const uk = ask("GB", false);
  assert.deepEqual(uk.configuration, { recipient: { capabilities: { bank_accounts: { fps: { requested: true } } } } });
  assert.deepEqual(uk.identity, { country: "gb", entity_type: "individual" });
  assert.deepEqual([uk.contact_email, uk.display_name, uk.metadata], ["a@example.com", "The Pod", { partner: "p1" }]);
  const fr = ask("FR", true);
  assert.deepEqual(fr.configuration, { recipient: { capabilities: { bank_accounts: { local: { requested: true } } } } });
  assert.equal(fr.identity!.entity_type, "company");
});

test("Stripe's form is asked for with only the fields it knows", () => {
  // It refuses a whole request over one unknown field.
  assert.deepEqual(payeeFormParams("acct_1", "https://a.example/p"), {
    account: "acct_1",
    use_case: { type: "account_onboarding", account_onboarding: { refresh_url: "https://a.example/p", return_url: "https://a.example/p" } },
  });
});
