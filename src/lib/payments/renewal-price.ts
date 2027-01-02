// What a licence costs when it renews: the app's setting, and the email that must come before a rise.
import { appUrl, findLicenceApp, length, licenceApps, priceText, type RenewalPrice, type Terms } from "../apps";
import { withTerms } from "../apps/terms";
import { prisma } from "../prisma";
import { mailer, type Mailer } from "./key-email";
import { stripeApi, type StripeApi } from "./stripe";

const DAY = 86400_000;
/** The terms promise 30 days; a day more, so that an email that is slow still arrives in time. */
const LEAST_DAYS = 31;
/** From this long before a renewal its price is looked at. Until then the app's price may change back. */
const OPEN_DAYS = 45;
const CHECK_EVERY = 3600_000, EVERY_MS = 10 * 60_000, BATCH = 50;

/** With shorter licences there is never time for the email. */
export const canRise = (licenceDays: number) => licenceDays > OPEN_DAYS;

interface Priced { renewal: string | null; renewsAt: Date | null; boughtPence: number | null; renewalPence: number | null; renewalDays: number | null; priceNoticePence: number | null; priceNoticeFor: Date | null }

/** What the setting asks for, or what it is already where the setting says nothing. Only "current" can raise it. */
function wanted({ boughtPence, renewalPence, renewalDays }: Priced, terms: Terms): number | null {
  // Nothing to pay stays so: Stripe would bill at once for a price put on a free one.
  if (!renewalPence) return renewalPence;
  const kept = Math.min(boughtPence || renewalPence, renewalPence);
  if (terms.renewalPrice === "bought") return kept;
  // A price for another length of time can't be compared.
  if (!terms.pricePence || renewalDays !== terms.licenceDays) return renewalPence;
  return terms.renewalPrice === "lower" ? Math.min(kept, terms.pricePence) : terms.pricePence;
}

const announced = (l: Priced) => (l.priceNoticeFor && l.renewsAt && l.priceNoticeFor.getTime() === l.renewsAt.getTime() ? l.priceNoticePence : null);

/** What the next renewal will cost before VAT as things are now, or null if it isn't known or won't renew. */
export function nextPrice(l: Priced, terms: Terms, now = new Date()): { pence: number; needsEmail: boolean } | null {
  const pence = wanted(l, terms);
  if (l.renewal !== "active" || !l.renewsAt || pence === null) return null;
  const told = Math.max(l.renewalPence!, announced(l) ?? 0);
  if (pence <= told) return { pence, needsEmail: false };
  return l.renewsAt.getTime() - now.getTime() >= LEAST_DAYS * DAY ? { pence, needsEmail: true } : { pence: told, needsEmail: false };
}

/** How many licences would renew for more or for less than now with these terms. */
export async function effectOf(app: string, terms: Terms): Promise<{ up: number; down: number }> {
  const licences = await prisma.licence.findMany({ where: { app, renewal: "active", isRevoked: false, stripeSubscriptionId: { not: null } } });
  const change = licences.map((l) => (wanted(l, terms) ?? 0) - (l.renewalPence ?? 0));
  return { up: change.filter((c) => c > 0).length, down: change.filter((c) => c < 0).length };
}

/** What buyers are promised, on the buy page and in the terms. */
export function renewalPromise(choice: RenewalPrice): { buy: string; terms: string } {
  return {
    bought: { buy: "at this price", terms: "At the moment, each licence renews at the full price on the day it was bought, even if new buyers pay something else." },
    current: { buy: "at our full price on that day, which may be higher or lower than this price,", terms: "Each renewal is at our full price on that day, which may be higher or lower than what you paid before." },
    lower: { buy: "at this price, or at our full price on that day if that is lower,", terms: "At the moment, if our full price has gone down by the time you renew, you pay the lower price. If it has gone up, you keep yours." },
  }[choice];
}

interface Rise { appName: string; oldPence: number; newPence: number; isWithVat: boolean; days: number; renewsAt: Date; portalUrl: string | null; supportUrl: string }

const longDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

export function riseEmail(m: Rise) {
  const date = longDate.format(m.renewsAt), term = length(m.days), per = term.startsWith("a ") ? term : `for ${term}`;
  return {
    subject: `The price of your ${m.appName} licence changes on ${date}`,
    text: [
      `Your ${m.appName} licence renews on ${date}. From that day it costs ${priceText(m.newPence)} ${per} instead of ${priceText(m.oldPence)}, ${m.isWithVat ? "including VAT" : "before any tax"}.`,
      "If you are happy with that, you don’t need to do anything.",
      `If you don’t want to pay the new price, turn renewal off before ${date}. You won’t be charged, and your licence works until the end of the time you have paid for.${m.portalUrl ? ` You can do that here:\n${m.portalUrl}` : ` Write to us and we will do it for you: ${m.supportUrl}`}`,
      `Help: ${m.supportUrl}`,
    ].join("\n\n"),
  };
}

async function announce(licence: { id: string; app: string; email: string }, from: number, to: number, days: number, renewsAt: Date, api: StripeApi, send: Mailer) {
  const app = findLicenceApp(licence.app)!;
  const paid = await prisma.payment.findFirst({ where: { licenceId: licence.id, country: { not: "" } }, orderBy: { createdAt: "desc" }, select: { country: true } });
  // In what they pay in all, as they know it from their card.
  const vat = async (pence: number) => (paid ? (await api.tax(pence, paid.country)).taxPence : 0);
  const [oldVat, newVat] = [await vat(from), await vat(to)];
  await send(licence.email, riseEmail({
    appName: app.name, oldPence: from + oldVat, newPence: to + newVat, isWithVat: newVat > 0, days, renewsAt,
    portalUrl: process.env.STRIPE_PORTAL_LOGIN_URL || null, supportUrl: `${appUrl(app)}/support`,
  }));
  await prisma.licence.update({ where: { id: licence.id }, data: { priceNoticePence: to, priceNoticeFor: renewsAt, priceNoticeAt: new Date() } });
}

async function review(id: string, api: StripeApi, send: Mailer, now: Date) {
  const before = await prisma.licence.findUniqueOrThrow({ where: { id } });
  // Stripe is asked, as it is what will charge them.
  const { pricePence, periodDays, periodEnd, renewal } = await api.subscription(before.stripeSubscriptionId!);
  if (pricePence === null || periodDays === null) throw new Error("Stripe gave no price for this licence");
  const licence = await prisma.licence.update({
    where: { id },
    data: { renewalPence: pricePence, renewalDays: periodDays, boughtPence: before.boughtPence ?? pricePence },
  });
  const left = periodEnd.getTime() - now.getTime();
  if (renewal !== "active" || left <= 0 || left > OPEN_DAYS * DAY) return;

  const at = { ...licence, renewsAt: periodEnd }, terms = await withTerms(findLicenceApp(licence.app)!);
  let pence = wanted(at, terms)!, told = announced(at), problem: unknown;
  if (pence > Math.max(pricePence, told ?? 0) && left >= LEAST_DAYS * DAY) {
    try {
      await announce(licence, pricePence, pence, periodDays, periodEnd, api, send);
      told = pence;
    } catch (err) {
      problem = err;
    }
  }
  // Never more than an email has said.
  if (pence > pricePence) pence = Math.min(pence, Math.max(pricePence, told ?? 0));
  if (pence !== pricePence) {
    await api.setRenewalPrice(licence.stripeSubscriptionId!, pence);
    await prisma.licence.update({ where: { id }, data: { renewalPence: pence } });
  }
  if (problem) throw problem;
}

/** Gives licences that renew soon the price the app's setting says. Each is looked at once an hour. */
export async function reviewRenewals(api: StripeApi, send: Mailer, now = new Date()) {
  const isDue = { OR: [{ priceCheckedAt: null }, { priceCheckedAt: { lte: new Date(now.getTime() - CHECK_EVERY) } }] };
  const due = await prisma.licence.findMany({
    where: {
      app: { in: licenceApps().map((a) => a.slug) }, stripeSubscriptionId: { not: null }, renewal: "active", isRevoked: false,
      AND: [isDue, { OR: [{ renewalPence: null }, { renewsAt: { gt: now, lte: new Date(now.getTime() + OPEN_DAYS * DAY) } }] }],
    },
    orderBy: { renewsAt: "asc" }, take: BATCH, select: { id: true },
  });
  for (const { id } of due) {
    // During a deployment two servers run: only one of them gets it.
    const { count } = await prisma.licence.updateMany({ where: { id, ...isDue }, data: { priceCheckedAt: now } });
    if (!count) continue;
    let priceError = "";
    try {
      await review(id, api, send, now);
    } catch (err) {
      priceError = (err instanceof Error && err.message) || "no reason given";
      console.error(`[Renewal] The price of licence ${id} was not settled:`, priceError);
    }
    await prisma.licence.updateMany({ where: { id }, data: { priceError } });
  }
}

/** Every ten minutes for as long as the server runs, one run at a time. */
export function startRenewalPrices() {
  const started = globalThis as { renewalPricesStarted?: boolean };
  if (started.renewalPricesStarted) return;
  started.renewalPricesStarted = true;
  const run = async () => {
    try {
      const api = stripeApi();
      if (api) await reviewRenewals(api, mailer);
    } catch (err) {
      console.error("[Renewal] Run failed:", err instanceof Error ? err.message : err);
    }
    setTimeout(run, EVERY_MS).unref();
  };
  setTimeout(run, 60_000).unref();
}
