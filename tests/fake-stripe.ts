import type { StripeApi } from "../src/lib/payments/stripe";

const periodEnd = new Date("2028-01-01T00:00:00Z");

/** Stripe for tests: notes each call by name and gives fixed answers. Signatures are not checked. */
export function fakeStripe(overrides: Partial<StripeApi> = {}): StripeApi & { calls: string[] } {
  let products = 0;
  const fake: StripeApi = {
    event: (raw) => JSON.parse(raw),
    subscription: async (id) => ({ id, customerId: "cus_1", app: "inziteaudio", claim: null, partner: null, offer: null, place: null, email: "a@example.com", renewal: "active", periodEnd, pricePence: 999, periodDays: 365 }),
    invoice: async (invoice) => ({
      id: invoice.id, subscriptionId: "sub_1", paymentIntentId: "pi_1", chargeId: "ch_1", email: "a@example.com",
      amountPence: 1199, taxPence: 200, country: "GB", currency: "gbp", kind: "new", periodEnd, refundedPence: 0,
    }),
    checkout: async () => "https://checkout.stripe.com/c/pay/cs_test_1",
    checkoutForOne: async () => ({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }),
    endCheckout: async () => true,
    tax: async () => ({ taxPence: 200, ratePercent: 20 }),
    refund: async () => {},
    charge: async (id) => ({ id, paymentIntentId: "pi_1", amountPence: 1199, refundedPence: 0 }),
    stopRenewal: async () => {},
    setRenewalPrice: async () => {},
    cancelNow: async () => {},
    planSubscription: async (id) => ({
      id, customerId: "cus_1", app: "pecc", kind: "plan", account: "org_1", email: "a@example.com",
      status: "active", tier: "team", interval: "month", extraSeats: 0, periodStart: new Date("2027-01-01T00:00:00Z"), periodEnd, scheduleId: null, created: new Date("2027-01-01T00:00:00Z"),
    }),
    updatePlanNow: async () => {},
    schedulePlanChange: async () => {},
    planSchedule: async () => null,
    releasePlanSchedule: async () => {},
    portal: async () => "https://billing.stripe.com/p/session/test_1",
    createProduct: async () => `prod_${++products}`,
    renameProduct: async () => {},
    newPayee: async () => "acct_payee",
    payeeForm: async () => "https://connect.stripe.com/setup/1",
    isPayeeReady: async () => false,
    ...overrides,
  };
  const calls: string[] = [];
  const noted = Object.entries(fake).map(([name, call]: [string, (...args: never[]) => unknown]) => [
    name,
    (...args: never[]) => {
      calls.push(name);
      return call(...args);
    },
  ]);
  return { ...(Object.fromEntries(noted) as StripeApi), calls };
}
