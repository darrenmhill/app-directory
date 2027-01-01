// What a code does at the checkout, whoever gave it: a partner's, or an offer.
import type { AppInfo } from "../apps";
import { SlidingLimit } from "../sliding-limit";
import { findOffer } from "./offers";
import { couponFor, discounted } from "./partner-terms";
import { findPartner } from "./partners";

export interface Code {
  code: string;
  /** The first payment, before VAT. Later ones are at the app's price. */
  firstPence: number;
  /** The Stripe coupon that makes it so, for one payment; null when it is the full price. */
  coupon: string | null;
  /** Kept on the subscription, for the first payment's record. */
  marks: Record<string, string>;
  /** The offer it is, which only so many buyers may use. */
  offerId?: string;
  /** False when it ends after the first period, with nothing more to pay. */
  renews: boolean;
}

/** What the code does for this app, or null if it isn't known or has ended. The app needs a price. */
export async function findCode(typed: unknown, app: AppInfo): Promise<Code | null> {
  const price = app.pricePence!;
  const partner = await findPartner(typed, app.slug);
  if (partner) {
    const first = discounted(price, partner.discountPercent);
    // The share is in pence and before VAT, so that the buyer's country and currency don't change it.
    const marks = { partner: partner.id, partnerShare: String(Math.round((first * partner.sharePercent) / 100)) };
    return { code: partner.code, firstPence: first, coupon: partner.discountPercent ? couponFor(partner.discountPercent) : null, marks, renews: true };
  }
  const offer = await findOffer(typed, app.slug);
  if (!offer) return null;
  const off = Math.max(0, price - offer.firstPence);
  // Named by what it takes off: after a change of price there is none until it is made, and never a wrong sum.
  const coupon = offer.firstPence === 0 ? couponFor(100) : off ? `first-payment-minus-${off}` : null;
  return { code: offer.code, firstPence: price - off, coupon, marks: { offer: offer.id }, offerId: offer.id, renews: offer.renews };
}

// On globalThis, as the page and the checkout load this module separately.
const wrongCodes = ((globalThis as unknown as { wrongCodes?: SlidingLimit }).wrongCodes ??= new SlidingLimit(20, 3600_000));

/** The same for a visitor, who after too many wrong codes is told nothing for a while. */
export async function tryCode(typed: unknown, app: AppInfo, visitor: string, wrong = wrongCodes): Promise<Code | "busy" | null> {
  if (!wrong.hasRoom(visitor)) return "busy";
  const code = await findCode(typed, app);
  if (!code) wrong.allow(visitor);
  return code;
}
