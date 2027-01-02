// All Stripe access. Field paths used, from stripe 23.4.0 (API 2026-12-16.endive):
// Subscription: id, status, cancel_at_period_end, cancel_at, metadata.app, customer (.id, .email),
//   items.data[].current_period_end, metadata.claim,
//   metadata.partner, metadata.partnerShare, metadata.offer, metadata.place
// Invoice: id, parent.subscription_details.subscription, billing_reason, customer_email,
//   customer_address.country, amount_paid, total_taxes[].amount, currency, lines.data[].period.end
// Invoice's payment (not on the invoice): invoicePayments.list → data[].payment
//   { type, payment_intent (.latest_charge .amount_refunded), charge (.amount_refunded) }
// Charge: id, payment_intent, amount, amount_refunded
// Account (v2), for a partner who is paid: id, configuration.recipient.capabilities.bank_accounts.*.status
// Tax calculation: tax_amount_exclusive, tax_breakdown[0].tax_rate_details.percentage_decimal
// Plan subscription: metadata.{app,kind,account,tier}, schedule, items.data[] { id, quantity, metadata.role,
//   price.unit_amount, price.recurring.interval, price.product (expanded).{id,metadata.role} }
// Subscription schedule: status, current_phase.{start_date,end_date}, phases[] { start_date, end_date, trial_end,
//   metadata, items[] { price (expanded: unit_amount, recurring.interval, product.{id,metadata.role}), quantity, metadata.role } }
// Updates and schedule phases take price_data with a product ID only (no product_data), so plans
// are billed under products made once with createProduct.
import Stripe from "stripe";

export type Renewal = "active" | "cancelling" | "past_due" | "ended";
export interface SubscriptionFacts { id: string; customerId: string; app: string | null; /** The hash of the secret that the buyer's browser keeps. */ claim: string | null; /** Whose code was used, and their share of the first payment. */ partner: { id: string; sharePence: number } | null; /** The offer that was used. */ offer: string | null; /** Which of the offer's places. */ place: string | null; email: string; renewal: Renewal; periodEnd: Date; /** What it renews at before VAT, and how long that pays for. Null if it can't be read. */ pricePence: number | null; periodDays: number | null }
export interface InvoiceFacts { id: string; subscriptionId: string | null; paymentIntentId: string | null; chargeId: string | null; email: string; amountPence: number; taxPence: number; country: string; currency: string; kind: PaymentKind; periodEnd: Date; refundedPence: number }
export interface ChargeFacts { id: string; paymentIntentId: string | null; amountPence: number; refundedPence: number }
export interface TaxQuote { taxPence: number; ratePercent: number }

/** What a payment was for: the first period, a later one, or a change charged pro rata (a plan's upgrade or added seats). */
export type PaymentKind = "new" | "renewal" | "change";
/** `incomplete`: the first payment hasn't gone through, so it isn't a subscription yet. */
export type PlanStatus = "trialing" | "incomplete" | Renewal;
export type PlanInterval = "month" | "year";
export interface PlanSubscriptionFacts {
  id: string; customerId: string; app: string | null; kind: string | null; account: string | null; email: string;
  status: PlanStatus; tier: string | null; interval: PlanInterval | null; extraSeats: number; periodStart: Date; periodEnd: Date; scheduleId: string | null;
  /** When Stripe made it: of two for one organisation, the older is kept. */
  created: Date;
  /** What its items are billed at now (unknown: priced as the plan is now). */
  prices?: PlanItemPrices;
}
/** The change waiting in a subscription schedule, from the phase after the current one. */
export interface PlanScheduleFacts { tier: string | null; interval: PlanInterval | null; extraSeats: number; from: Date; prices?: PlanItemPrices }
/** An item's price in pence before VAT, under its product. */
export interface ItemPrice { productId: string; unitAmount: number }
/** Null for an item that isn't there, or whose price can't be read. */
export interface PlanItemPrices { base: ItemPrice | null; extra: ItemPrice | null }
/** Prices in pence before VAT, billed under products made with createProduct. */
export interface PlanItems {
  base: { productId: string; unitAmount: number; interval: PlanInterval };
  extra?: { productId: string; unitAmount: number; interval: PlanInterval; quantity: number };
}

/** How long a call may take, for calls made while a transaction holds locks. */
export type CallOptions = Pick<Stripe.RequestOptions, "timeout" | "maxNetworkRetries">;
/**
 * For calls made while a plan event's transaction holds its locks: two tries of at most 6
 * seconds. This bounds each call; the plan webhook also checks, before each call, that the
 * longest it can take (`UNDER_LOCK_LONGEST_MS`) still fits in the transaction.
 */
export const UNDER_LOCK: CallOptions = { timeout: 6_000, maxNetworkRetries: 1 };
/** The longest one call with `UNDER_LOCK` can take: both tries, and the SDK's wait of at most 0.5 s between them, rounded up. */
export const UNDER_LOCK_LONGEST_MS = UNDER_LOCK.timeout! * (UNDER_LOCK.maxNetworkRetries! + 1) + 1_000;

/** A partner who is to be paid. */
export interface PayeeDetails { partnerId: string; name: string; email: string; country: string; isCompany: boolean }

export interface StripeApi {
  /** Throws if the signature is wrong. */
  event(raw: string, signature: string): Stripe.Event;
  subscription(id: string): Promise<SubscriptionFacts>;
  invoice(invoice: Stripe.Invoice): Promise<InvoiceFacts>;
  /** Answers the address of the Checkout page. */
  checkout(params: Stripe.Checkout.SessionCreateParams): Promise<string>;
  /** The same, for a Checkout that must be the only one: with its ID, to end it by. With `UNDER_LOCK`. */
  checkoutForOne(params: Stripe.Checkout.SessionCreateParams): Promise<{ id: string; url: string }>;
  /** Ends a Checkout so that it can't be paid. False when it already was. Up to three requests, each with `UNDER_LOCK`. */
  endCheckout(id: string): Promise<boolean>;
  /** The tax on a price before tax, for a buyer in this country. */
  tax(pricePence: number, country: string): Promise<TaxQuote>;
  /** Done already counts as done. */
  refund(paymentIntentId: string, options?: CallOptions): Promise<void>;
  /** What the charge is now, refunds included. */
  charge(id: string): Promise<ChargeFacts>;
  stopRenewal(subscriptionId: string): Promise<void>;
  /** From the next renewal on, before VAT. Nothing is charged or paid back now. */
  setRenewalPrice(subscriptionId: string, pence: number): Promise<void>;
  cancelNow(subscriptionId: string, options?: CallOptions): Promise<void>;
  planSubscription(id: string): Promise<PlanSubscriptionFacts>;
  /** Changes the plan at once and charges the difference pro rata now; fails if it can't be paid. Two requests, each with `UNDER_LOCK`. */
  updatePlanNow(id: string, items: PlanItems, metadata: Record<string, string>): Promise<void>;
  /** Moves to these items at `from` (the end of the paid period), with no refund or credit. Three requests, each with `UNDER_LOCK`. */
  schedulePlanChange(id: string, items: PlanItems, metadata: Record<string, string>, from: Date): Promise<void>;
  /** The change waiting in the schedule, or null when there is none. */
  planSchedule(scheduleId: string): Promise<PlanScheduleFacts | null>;
  /** Drops a waiting change: the subscription goes on as it is. One already released counts as done. Up to two requests, each with `UNDER_LOCK`. */
  releasePlanSchedule(scheduleId: string): Promise<void>;
  /** Answers the address of a Customer Portal session. */
  portal(customerId: string, returnUrl: string): Promise<string>;
  /** Answers the new product's ID. With `UNDER_LOCK`: a plan change makes products under its lock. */
  createProduct(name: string, metadata: Record<string, string>): Promise<string>;
  /** For a plan renamed in the admin panel: what invoices and the portal call it from then on. */
  renameProduct(id: string, name: string): Promise<void>;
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

/** A licence has one item. Of anything else no price is read, and none is changed. */
function licencePrice(s: Stripe.Subscription): { pricePence: number | null; periodDays: number | null } {
  const price = s.items.data.length === 1 ? s.items.data[0].price : null, every = price?.recurring;
  const days = every?.interval === "year" ? 365 * every.interval_count : every?.interval === "day" ? every.interval_count : null;
  return { pricePence: price?.unit_amount ?? null, periodDays: days };
}

/** The email is only there when the customer was expanded. */
export function subscriptionFacts(s: Stripe.Subscription): SubscriptionFacts {
  return {
    id: s.id,
    customerId: idOf(s.customer)!,
    app: s.metadata.app ?? null,
    claim: /^[0-9a-f]{64}$/.test(s.metadata.claim ?? "") ? s.metadata.claim : null,
    partner: s.metadata.partner && /^\d{1,9}$/.test(s.metadata.partnerShare ?? "") ? { id: s.metadata.partner, sharePence: Number(s.metadata.partnerShare) } : null,
    offer: s.metadata.offer || null,
    place: s.metadata.place || null,
    email: (typeof s.customer === "object" && "email" in s.customer && s.customer.email) || "",
    renewal: renewalOf(s),
    periodEnd: date(Math.max(...s.items.data.map((item) => item.current_period_end))),
    ...licencePrice(s),
  };
}

type Role = "base" | "extra";
type PlanItemLike = { metadata?: Stripe.Metadata | null; quantity?: number; price: string | Stripe.Price | Stripe.DeletedPrice };

/** Marked on the item, or else on its price's product (which Checkout made). */
function roleOf(item: PlanItemLike): string | undefined {
  const product = typeof item.price === "object" && "product" in item.price ? item.price.product : undefined;
  return item.metadata?.role ?? (typeof product === "object" && "metadata" in product ? product.metadata.role : undefined);
}

/** Its unit amount and product, when its price was expanded. */
function itemPrice(item: PlanItemLike | undefined): ItemPrice | null {
  const price = item?.price;
  if (typeof price !== "object" || !("unit_amount" in price) || typeof price.unit_amount !== "number") return null;
  const productId = idOf(price.product as string | { id: string } | null);
  return productId ? { productId, unitAmount: price.unit_amount } : null;
}

function planItemFacts(items: PlanItemLike[]): { interval: PlanInterval | null; extraSeats: number; prices: PlanItemPrices } {
  const base = items.find((item) => roleOf(item) === "base");
  const extra = items.find((item) => roleOf(item) === "extra");
  const interval: string | undefined = base && typeof base.price === "object" && "recurring" in base.price ? base.price.recurring?.interval : undefined;
  return {
    interval: interval === "month" || interval === "year" ? interval : null,
    extraSeats: extra?.quantity ?? 0,
    prices: { base: itemPrice(base), extra: itemPrice(extra) },
  };
}

/** The email is only there when the customer was expanded, the roles only when the products were. */
export function planSubscriptionFacts(s: Stripe.Subscription): PlanSubscriptionFacts {
  const renewal = renewalOf(s);
  return {
    id: s.id,
    customerId: idOf(s.customer)!,
    app: s.metadata.app ?? null,
    kind: s.metadata.kind ?? null,
    account: s.metadata.account ?? null,
    email: (typeof s.customer === "object" && "email" in s.customer && s.customer.email) || "",
    status: s.status === "incomplete" ? "incomplete" : renewal === "active" && s.status === "trialing" ? "trialing" : renewal,
    tier: s.metadata.tier ?? null,
    ...planItemFacts(s.items.data),
    periodStart: date(Math.max(...s.items.data.map((item) => item.current_period_start))),
    periodEnd: date(Math.max(...s.items.data.map((item) => item.current_period_end))),
    scheduleId: idOf(s.schedule),
    created: date(s.created),
  };
}

/** A plan's price, before VAT, under its product. */
export const priceData = ({ productId, unitAmount, interval }: PlanItems["base"]) => ({
  currency: "gbp",
  product: productId,
  unit_amount: unitAmount,
  recurring: { interval },
  tax_behavior: "exclusive" as const,
});

/** The items of the plan's next phase. No extra item with no extra seats. */
function phaseItems(items: PlanItems): Stripe.SubscriptionScheduleUpdateParams.Phase.Item[] {
  const role = (r: Role) => ({ metadata: { role: r } });
  const out: Stripe.SubscriptionScheduleUpdateParams.Phase.Item[] = [{ price_data: priceData(items.base), quantity: 1, ...role("base") }];
  if (items.extra && items.extra.quantity > 0) out.push({ price_data: priceData(items.extra), quantity: items.extra.quantity, ...role("extra") });
  return out;
}

export function chargeFacts(c: Stripe.Charge): ChargeFacts {
  return { id: c.id, paymentIntentId: idOf(c.payment_intent), amountPence: c.amount, refundedPence: c.amount_refunded };
}

/** From the invoice's `billing_reason`. Anything else (a manual invoice, say) counts as a renewal, as it always has. */
function paymentKind(reason: Stripe.Invoice.BillingReason | null): PaymentKind {
  if (reason === "subscription_create") return "new";
  if (reason === "subscription_update") return "change";
  return "renewal";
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
    kind: paymentKind(invoice.billing_reason),
    // The line's period is what was paid for; invoice.period_end is not.
    periodEnd: date(Math.max(...invoice.lines.data.map((line) => line.period.end))),
    refundedPence: typeof charge === "object" ? (charge?.amount_refunded ?? 0) : 0,
  };
}

/** Stripe refuses the whole request over a field it doesn't know, so what is made here must fit its type exactly. */
export function payeeFormParams(account: string, page: string): Stripe.V2.Core.AccountLinkCreateParams {
  return { account, use_case: { type: "account_onboarding", account_onboarding: { refresh_url: page, return_url: page } } };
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
export async function cancelSubscription(stripe: Stripe, id: string, options?: CallOptions): Promise<void> {
  try {
    await stripe.subscriptions.cancel(id, {}, options);
  } catch (err) {
    if (!(err instanceof Stripe.errors.StripeInvalidRequestError)) throw err;
    if (err.code === "resource_missing") return;
    if ((await stripe.subscriptions.retrieve(id, {}, options)).status !== "canceled") throw err;
  }
}

/**
 * Refunds a payment in full. One already refunded counts as done, so that an event that comes
 * again after a refund went through isn't refused for ever; any other failure is thrown.
 */
export async function refundPayment(stripe: Stripe, paymentIntentId: string, options?: CallOptions): Promise<void> {
  try {
    await stripe.refunds.create({ payment_intent: paymentIntentId }, options);
  } catch (err) {
    if (err instanceof Stripe.errors.StripeInvalidRequestError && err.code === "charge_already_refunded") return;
    throw err;
  }
}

/**
 * Drops a schedule's waiting change. One already released (or otherwise finished) counts as
 * done; any other failure is thrown.
 */
export async function releaseSchedule(stripe: Stripe, scheduleId: string, options?: CallOptions): Promise<void> {
  try {
    await stripe.subscriptionSchedules.release(scheduleId, {}, options);
  } catch (err) {
    if (!(err instanceof Stripe.errors.StripeInvalidRequestError)) throw err;
    const { status } = await stripe.subscriptionSchedules.retrieve(scheduleId, {}, options);
    if (status === "active" || status === "not_started") throw err;
  }
}

// Page rendering waits for this one, so it gives up quickly.
const WHILE_RENDERING = { timeout: 3000, maxNetworkRetries: 0 };

/** Exported for tests only. */
export function stripeAdapter(stripe: Stripe, webhookSecret: string): StripeApi {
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

    async checkoutForOne(params) {
      const { id, url } = await stripe.checkout.sessions.create(params, UNDER_LOCK);
      if (!url) throw new Error("Stripe gave no Checkout address");
      return { id, url };
    },

    async endCheckout(id) {
      const status = async () => (await stripe.checkout.sessions.retrieve(id, {}, UNDER_LOCK)).status;
      let now = await status();
      if (now === "open") {
        try {
          now = (await stripe.checkout.sessions.expire(id, {}, UNDER_LOCK)).status;
        } catch (err) {
          // Paid, or run out, in between.
          now = await status();
          if (now === "open") throw err;
        }
      }
      return now === "expired";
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

    refund: (paymentIntentId, options) => refundPayment(stripe, paymentIntentId, options),

    async charge(id) {
      return chargeFacts(await stripe.charges.retrieve(id));
    },

    async stopRenewal(subscriptionId) {
      await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true });
    },

    async setRenewalPrice(subscriptionId, pence) {
      const { items } = await stripe.subscriptions.retrieve(subscriptionId);
      const [item, ...others] = items.data, every = item?.price.recurring;
      if (!every || others.length) throw new Error("This subscription isn't a licence's");
      // The same length, so the day it renews stays.
      await stripe.subscriptions.update(subscriptionId, {
        items: [{
          id: item.id,
          quantity: item.quantity,
          price_data: {
            currency: item.price.currency,
            product: idOf(item.price.product)!,
            unit_amount: pence,
            recurring: { interval: every.interval, interval_count: every.interval_count },
            tax_behavior: "exclusive",
          },
        }],
        proration_behavior: "none",
      });
    },

    cancelNow: (subscriptionId, options) => cancelSubscription(stripe, subscriptionId, options),

    async planSubscription(id) {
      return planSubscriptionFacts(await stripe.subscriptions.retrieve(id, { expand: ["items.data.price.product", "customer"] }, UNDER_LOCK));
    },

    async updatePlanNow(id, items, metadata) {
      // The item IDs are read fresh, so a change never adds a second base or extra item.
      const current = await stripe.subscriptions.retrieve(id, { expand: ["items.data.price.product"] }, UNDER_LOCK);
      const existing = (role: Role) => current.items.data.find((item) => roleOf(item) === role);
      const [base, extra] = [existing("base"), existing("extra")];
      const next: Stripe.SubscriptionUpdateParams.Item[] = phaseItems(items).map((item) => {
        const id = (item.metadata!.role === "base" ? base : extra)?.id;
        return id ? { id, ...item } : item;
      });
      if (extra && !next.some((item) => item.id === extra.id)) next.push({ id: extra.id, deleted: true });
      await stripe.subscriptions.update(id, {
        items: next,
        metadata,
        proration_behavior: "always_invoice",
        payment_behavior: "error_if_incomplete",
      }, UNDER_LOCK);
    },

    async schedulePlanChange(id, items, metadata, from) {
      const subscription = await stripe.subscriptions.retrieve(id, {}, UNDER_LOCK);
      const scheduleId = idOf(subscription.schedule);
      const schedule = scheduleId
        ? await stripe.subscriptionSchedules.retrieve(scheduleId, {}, UNDER_LOCK)
        : await stripe.subscriptionSchedules.create({ from_subscription: id }, UNDER_LOCK);
      const current = schedule.phases.find((phase) => phase.start_date === schedule.current_phase?.start_date) ?? schedule.phases[0];
      const start = Math.floor(from.getTime() / 1000);
      // Only the current phase is kept as it is: a change already waiting is replaced. Tax is
      // set on each phase so that it doesn't depend on what Stripe copied from the subscription.
      await stripe.subscriptionSchedules.update(schedule.id, {
        end_behavior: "release",
        proration_behavior: "none",
        phases: [
          {
            start_date: current.start_date,
            end_date: start,
            automatic_tax: { enabled: true },
            ...(current.trial_end ? { trial_end: current.trial_end } : {}),
            ...(current.metadata ? { metadata: current.metadata } : {}),
            items: current.items.map((item) => ({ price: idOf(item.price)!, quantity: item.quantity, metadata: item.metadata ?? {} })),
          },
          {
            start_date: start,
            automatic_tax: { enabled: true },
            // Of its own: the one above is only for this update
            proration_behavior: "none",
            duration: { interval: items.base.interval, interval_count: 1 },
            metadata,
            items: phaseItems(items),
          },
        ],
      }, UNDER_LOCK);
    },

    async planSchedule(scheduleId) {
      const schedule = await stripe.subscriptionSchedules.retrieve(scheduleId, { expand: ["phases.items.price.product"] }, UNDER_LOCK);
      if (schedule.status !== "active" && schedule.status !== "not_started") return null;
      const currentEnd = schedule.current_phase?.end_date;
      const next = schedule.phases.find((phase) => currentEnd !== undefined && phase.start_date >= currentEnd);
      if (!next) return null;
      return { tier: next.metadata?.tier ?? null, ...planItemFacts(next.items), from: date(next.start_date) };
    },

    releasePlanSchedule: (scheduleId) => releaseSchedule(stripe, scheduleId, UNDER_LOCK),

    async portal(customerId, returnUrl) {
      const { url } = await stripe.billingPortal.sessions.create({ customer: customerId, return_url: returnUrl });
      return url;
    },

    async createProduct(name, metadata) {
      return (await stripe.products.create({ name, metadata }, UNDER_LOCK)).id;
    },

    async renameProduct(id, name) {
      await stripe.products.update(id, { name }, UNDER_LOCK);
    },

    async newPayee(details) {
      return (await stripe.v2.core.accounts.create(payeeParams(details))).id;
    },

    async payeeForm(account, page) {
      return (await stripe.v2.core.accountLinks.create(payeeFormParams(account, page))).url;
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
  return stripeAdapter(client, webhookSecret);
}

export function dashboardUrl(kind: "payments" | "subscriptions", id: string): string {
  const test = /^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? "") ? "/test" : "";
  return `https://dashboard.stripe.com${test}/${kind}/${id}`;
}
