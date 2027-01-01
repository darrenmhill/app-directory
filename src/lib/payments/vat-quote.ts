import { length, priceText, type AppInfo } from "../apps";
import type { StripeApi } from "./stripe";

export type Quote =
  | { kind: "vat"; beforePence: number; taxPence: number; ratePercent: number }
  | { kind: "none" | "unknown" | "other"; beforePence: number };

const KEPT = 24 * 3600_000, FAILURE_KEPT = 5 * 60_000, PATIENCE = 3000;
const cache = new Map<string, { at: number; keptFor: number; value: Promise<Quote> }>();

async function ask(beforePence: number, country: string, api: StripeApi): Promise<Quote> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const { taxPence, ratePercent } = await Promise.race([
      api.tax(beforePence, country),
      new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Error("no answer in time")), PATIENCE))),
    ]);
    return taxPence > 0 ? { kind: "vat", beforePence, taxPence, ratePercent } : { kind: "none", beforePence };
  } catch (err) {
    console.error(`[VAT] No quote for ${country}:`, err instanceof Error ? err.message : err);
    return { kind: "unknown", beforePence };
  } finally {
    clearTimeout(timer);
  }
}

/** What a buyer in this country pays for an app that has a price. Never fails, and never keeps a page waiting long. */
export async function quote(app: AppInfo, country: string, api: StripeApi | null, now = Date.now()): Promise<Quote> {
  const beforePence = app.pricePence!;
  if (beforePence === 0) return { kind: "none", beforePence };
  if (country === "OTHER") return { kind: "other", beforePence };
  if (!api) return { kind: "unknown", beforePence };
  const key = `${app.slug}:${beforePence}:${country}`, kept = cache.get(key);
  if (kept && now - kept.at < kept.keptFor) return kept.value;
  // Kept at once, so that pages rendering together ask only once.
  const entry = { at: now, keptFor: KEPT, value: ask(beforePence, country, api) };
  cache.set(key, entry);
  const answer = await entry.value;
  if (answer.kind === "unknown") entry.keptFor = FAILURE_KEPT;
  return answer;
}

export function priceLine(q: Quote, days: number): string {
  const term = length(days);
  return line(q, term.startsWith("a ") ? term : `for ${term}`);
}

/** The same for a first payment by a code, which `q` has already taken off: the first of more, or the only one. */
export function firstPriceLine(q: Quote, days: number, renews = true): string {
  const time = renews ? `for the first ${length(days).replace(/^a /, "")}` : `for ${length(days)}`;
  return q.beforePence === 0 ? `Free ${time}` : line(q, time);
}

function line(q: Quote, time: string): string {
  const price = (pence: number) => `${priceText(pence)} ${time}`;
  if (q.kind === "vat") return `${price(q.beforePence + q.taxPence)}, including ${Number(q.ratePercent.toFixed(1))}% VAT`;
  const tax = { none: "No VAT.", unknown: "VAT is added at checkout.", other: "Tax, if any, is shown at checkout." }[q.kind];
  return `${price(q.beforePence)}. ${tax}`;
}
