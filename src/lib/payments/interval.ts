/**
 * How often Stripe bills for a licence of this length, or null if it can't.
 * Only lengths Stripe certainly accepts: exactly a year, or 1 to 365 days.
 */
export function recurringFor(licenceDays: number): { interval: "year" | "day"; interval_count: number } | null {
  if (licenceDays === 365) return { interval: "year", interval_count: 1 };
  if (licenceDays >= 1 && licenceDays < 365) return { interval: "day", interval_count: licenceDays };
  return null;
}
