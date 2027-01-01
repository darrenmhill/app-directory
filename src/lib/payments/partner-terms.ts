// What the admin page needs too, so nothing here may touch the database.

/** Each but 0 is a coupon in Stripe for one payment, made there by hand. Add it there before adding it here. */
export const DISCOUNTS = [0, 5, 10, 15, 20, 25, 30, 50] as const;
export const couponFor = (percent: number) => `first-payment-${percent}`;

/** As Stripe rounds: the discount to the nearest penny. */
export const discounted = (pence: number, percent: number) => pence - Math.round((pence * percent) / 100);

/** What an offer's first payment can be: with the UK's 20% VAT, and before it. Each takes a coupon in Stripe, as above. */
export const FIRST_PAYMENTS = [{ pounds: 0, pence: 0 }, { pounds: 1, pence: 83 }, { pounds: 5, pence: 417 }, { pounds: 10, pence: 833 }, { pounds: 15, pence: 1250 }, { pounds: 20, pence: 1667 }];
export const MOST_USES = 1000;

const CODE = /^[A-Z0-9-]{3,30}$/;
/** As it is kept, or null if it can't be a code. */
export function tidyCode(code: unknown): string | null {
  const tidy = typeof code === "string" ? code.trim().toUpperCase() : "";
  return CODE.test(tidy) ? tidy : null;
}
