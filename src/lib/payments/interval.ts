/**
 * How long a Stripe licence lasts beyond the period paid for. A renewal is charged about an hour
 * after its period starts, and the licence must not stop in between.
 */
export const RENEWAL_MARGIN_DAYS = 2;

/**
 * How often Stripe bills for a licence of this length, or null if it can't.
 * Only lengths Stripe certainly accepts: exactly a year, or 1 to 365 days.
 */
export function recurringFor(licenceDays: number): { interval: "year" | "day"; interval_count: number } | null {
  if (licenceDays === 365) return { interval: "year", interval_count: 1 };
  if (licenceDays >= 1 && licenceDays < 365) return { interval: "day", interval_count: licenceDays };
  return null;
}
