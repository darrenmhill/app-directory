// All Stripe access. Field paths used, from stripe 23.4.0 (API 2026-12-16.endive):
// Subscription: id, status, cancel_at_period_end, cancel_at, metadata.app, customer (.id, .email),
//   items.data[].current_period_end, metadata.claim,
//   metadata.partner, metadata.partnerShare
// Invoice: id, parent.subscription_details.subscription, billing_reason, customer_email,
//   customer_address.country, amount_paid, total_taxes[].amount, currency, lines.data[].period.end
// Invoice's payment (not on the invoice): invoicePayments.list → data[].payment
//   { type, payment_intent (.latest_charge .amount_refunded), charge (.amount_refunded) }
// Charge: id, payment_intent, amount, amount_refunded
// Account (v2), for a partner who is paid: id, configuration.recipient.capabilities.bank_accounts.*.status
// Tax calculation: tax_amount_exclusive, tax_breakdown[0].tax_rate_details.percentage_decimal
import Stripe from "stripe";

export type Renewal = "active" | "cancelling" | "past_due" | "ended";
export interface SubscriptionFacts { id: string; customerId: string; app: string | null; /** The hash of the secret that the buyer's browser keeps. */ claim: string | null; /** Whose code was used, and their share of the first payment. */ partner: { id: string; sharePence: number } | null; email: string; renewal: Renewal; periodEnd: Date }
export interface InvoiceFacts { id: string; subscriptionId: string | null; paymentIntentId: string | null; chargeId: string | null; email: string; amountPence: number; taxPence: number; country: string; currency: string; kind: "new" | "renewal"; periodEnd: Date; refundedPence: number }
export interface ChargeFacts { id: string; paymentIntentId: string | null; amountPence: number; refundedPence: number }
export interface TaxQuote { taxPence: number; ratePercent: number }

/** A partner who is to be paid. */
export interface PayeeDetails { partnerId: string; name: string; email: string; country: string; isCompany: boolean }

export interface StripeApi {
  /** Throws if the signature is wrong. */
  event(raw: string, signature: string): Stripe.Event;
  subscription(id: string): Promise<SubscriptionFacts>;
  invoice(invoice: Stripe.Invoice): Promise<InvoiceFacts>;
  /** Answers the address of the Checkout page. */
  checkout(params: Stripe.Checkout.SessionCreateParams): Promise<string>;
  /** The tax on a price before tax, for a buyer in this country. */
  tax(pricePence: number, country: string): Promise<TaxQuote>;
  refund(paymentIntentId: string): Promise<void>;
  stopRenewal(subscriptionId: string): Promise<void>;
  cancelNow(subscriptionId: string): Promise<void>;
  /** Answers the id of a new account that can only receive money. */
  newPayee(details: PayeeDetails): Promise<string>;
  /** Answers the address of Stripe's form for their bank details. It works once, for a few minutes, and ends at `page`. */
  payeeForm(accountId: string, page: string): Promise<string>;
  isPayeeReady(accountId: string): Promise<boolean>;
}

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : (value?.id ?? null));
const date = (seconds: number) => new Date(seconds * 1000);

function renewalOf(s: Stripe.Subscription): Renewal {
  if (s.status === "canceled" || s.status === "incomplete_expired") return "ended";
  if (s.status !== "active" && s.status !== "trialing") return "past_due";
  // The customer portal can set a date (cancel_at) instead of the flag.
  return s.cancel_at_period_end || s.cancel_at ? "cancelling" : "active";
}

/** The email is only there when the customer was expanded. */
export function subscriptionFacts(s: Stripe.Subscription): SubscriptionFacts {
  return {
    id: s.id,
    customerId: idOf(s.customer)!,
    app: s.metadata.app ?? null,
    claim: /^[0-9a-f]{64}$/.test(s.metadata.claim ?? "") ? s.metadata.claim : null,
    partner: s.metadata.partner && /^\d{1,9}$/.test(s.metadata.partnerShare ?? "") ? { id: s.metadata.partner, sharePence: Number(s.metadata.partnerShare) } : null,
    email: (typeof s.customer === "object" && "email" in s.customer && s.customer.email) || "",
    renewal: renewalOf(s),
    periodEnd: date(Math.max(...s.items.data.map((item) => item.current_period_end))),
  };
}

export function chargeFacts(c: Stripe.Charge): ChargeFacts {
  return { id: c.id, paymentIntentId: idOf(c.payment_intent), amountPence: c.amount, refundedPence: c.amount_refunded };
}

/** `payment` is how the invoice was paid, with its payment intent's charge, or its charge, expanded. */
export function invoiceFacts(invoice: Stripe.Invoice, payment: Stripe.InvoicePayment.Payment | undefined): InvoiceFacts {
  const intent = payment?.payment_intent;
  const charge = typeof intent === "object" ? intent.latest_charge : payment?.charge;
  return {
    id: invoice.id,
    subscriptionId: idOf(invoice.parent?.subscription_details?.subscription),
    paymentIntentId: idOf(intent),
    chargeId: idOf(charge),
    email: invoice.customer_email ?? "",
    amountPence: invoice.amount_paid,
    taxPence: (invoice.total_taxes ?? []).reduce((sum, tax) => sum + tax.amount, 0),
    country: invoice.customer_address?.country ?? "",
    currency: invoice.currency,
    kind: invoice.billing_reason === "subscription_create" ? "new" : "renewal",
    // The line's period is what was paid for; invoice.period_end is not.
    periodEnd: date(Math.max(...invoice.lines.data.map((line) => line.period.end))),
    refundedPence: typeof charge === "object" ? (charge?.amount_refunded ?? 0) : 0,
  };
}

/** From the UK, a UK bank is paid by Faster Payments, and one elsewhere by its own country's transfers. */
export function payeeParams({ partnerId, name, email, country, isCompany }: PayeeDetails): Stripe.V2.Core.AccountCreateParams {
  const requested = { requested: true };
  return {
    contact_email: email,
    display_name: name,
    identity: { country: country.toLowerCase(), entity_type: isCompany ? "company" : "individual" },
    configuration: { recipient: { capabilities: { bank_accounts: country === "GB" ? { fps: requested } : { local: requested } } } },
    metadata: { partner: partnerId },
  };
}

/**
 * Ends a subscription now. One that has already ended, or is gone, counts as done; any
 * other failure is thrown, because the customer would go on being billed.
 */
export async function cancelSubscription(stripe: Stripe, id: string): Promise<void> {
  try {
    await stripe.subscriptions.cancel(id);
  } catch (err) {
    if (!(err instanceof Stripe.errors.StripeInvalidRequestError)) throw err;
    if (err.code === "resource_missing") return;
    if ((await stripe.subscriptions.retrieve(id)).status !== "canceled") throw err;
  }
}

// Page rendering waits for this one, so it gives up quickly.
const WHILE_RENDERING = { timeout: 3000, maxNetworkRetries: 0 };

function adapter(stripe: Stripe, webhookSecret: string): StripeApi {
  return {
    event: (raw, signature) => stripe.webhooks.constructEvent(raw, signature, webhookSecret),

    async subscription(id) {
      return subscriptionFacts(await stripe.subscriptions.retrieve(id, { expand: ["customer"] }));
    },

    async invoice(invoice) {
      const expand = ["data.payment.payment_intent.latest_charge", "data.payment.charge"];
      const { data } = await stripe.invoicePayments.list({ invoice: invoice.id, status: "paid", expand });
      return invoiceFacts(invoice, data[0]?.payment);
    },

    async checkout(params) {
      const { url } = await stripe.checkout.sessions.create(params);
      if (!url) throw new Error("Stripe gave no Checkout address");
      return url;
    },

    async tax(pricePence, country) {
      const calculation = await stripe.tax.calculations.create(
        {
          currency: "gbp",
          line_items: [{ amount: pricePence, tax_behavior: "exclusive", reference: "price" }],
          customer_details: { address: { country }, address_source: "billing" },
        },
        WHILE_RENDERING,
      );
      return {
        taxPence: calculation.tax_amount_exclusive,
        ratePercent: Number(calculation.tax_breakdown[0]?.tax_rate_details.percentage_decimal ?? 0),
      };
    },

    async refund(paymentIntentId) {
      await stripe.refunds.create({ payment_intent: paymentIntentId });
    },

    async stopRenewal(subscriptionId) {
      await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true });
    },

    cancelNow: (subscriptionId) => cancelSubscription(stripe, subscriptionId),

    async newPayee(details) {
      return (await stripe.v2.core.accounts.create(payeeParams(details))).id;
    },

    async payeeForm(account, page) {
      const form = { configurations: ["recipient"], refresh_url: page, return_url: page };
      return (await stripe.v2.core.accountLinks.create({ account, use_case: { type: "account_onboarding", account_onboarding: form } })).url;
    },

    async isPayeeReady(id) {
      const { configuration } = await stripe.v2.core.accounts.retrieve(id, { include: ["configuration.recipient"] }, WHILE_RENDERING);
      const banks = configuration?.recipient?.capabilities?.bank_accounts;
      return [banks?.fps, banks?.local].some((bank) => bank?.status === "active");
    },
  };
}

let client: Stripe | undefined;

/** Null until both keys are set. */
export function stripeApi(): StripeApi | null {
  const { STRIPE_SECRET_KEY: key, STRIPE_WEBHOOK_SECRET: webhookSecret } = process.env;
  if (!key || !webhookSecret) return null;
  client ??= new Stripe(key, { apiVersion: Stripe.API_VERSION });
  return adapter(client, webhookSecret);
}

export function dashboardUrl(kind: "payments" | "subscriptions", id: string): string {
  const test = /^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? "") ? "/test" : "";
  return `https://dashboard.stripe.com${test}/${kind}/${id}`;
}
