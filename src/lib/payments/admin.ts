// What the admin panel shows of payments, and what it can do with one or with a licence's
// subscription. Payments are only read from the local copy: the webhook alone changes them.
import { NO_LINKS, reissueAndSend, revoke } from "../licensing/notices";
import { prisma } from "../prisma";
import type { SendKey } from "./key-email";
import { dashboardUrl, type StripeApi } from "./stripe";

export const STATUSES = ["paid", "partly_refunded", "refunded"] as const;
const PER_PAGE = 50;

export interface Totals { app: string; period: "month" | "all"; grossPence: number; vatPence: number; netPence: number }
export type PaymentRow = Awaited<ReturnType<typeof listPayments>>["rows"][number];

/** What is kept of a payment after refunds, and how much of that is VAT. */
export function netOf({ amountPence, taxPence, refundedPence }: { amountPence: number; taxPence: number; refundedPence: number }) {
  if (amountPence === 0) return { grossPence: 0, vatPence: 0, netPence: 0 };
  const grossPence = amountPence - refundedPence;
  const netPence = Math.round((grossPence * (amountPence - taxPence)) / amountPence);
  return { grossPence, vatPence: grossPence - netPence, netPence };
}

async function totalsFor(now: Date): Promise<Totals[]> {
  // Payments of the same sum, VAT and refund count as one group, so that netOf rounds each
  // payment as it would alone and the rows needn't all be loaded.
  const sum = (createdAt?: { gte: Date; lt: Date }) =>
    prisma.payment.groupBy({ by: ["app", "amountPence", "taxPence", "refundedPence"], where: { createdAt }, _count: { _all: true } });
  const year = now.getUTCFullYear(), month = now.getUTCMonth();
  const [thisMonth, all] = await Promise.all([sum({ gte: new Date(Date.UTC(year, month)), lt: new Date(Date.UTC(year, month + 1)) }), sum()]);

  const names = [...new Set(all.map((group) => group.app))].sort();
  return names.flatMap((app) =>
    ([["month", thisMonth], ["all", all]] as const).map(([period, groups]) => {
      const total = { app, period, grossPence: 0, vatPence: 0, netPence: 0 };
      for (const group of groups) {
        if (group.app !== app) continue;
        const one = netOf(group), n = group._count._all;
        total.grossPence += n * one.grossPence;
        total.vatPence += n * one.vatPence;
        total.netPence += n * one.netPence;
      }
      return total;
    }),
  );
}

/** A page of payments, newest first. The totals are of every payment, whatever is filtered. */
export async function listPayments({ app, status, page }: { app?: string; status?: string; page: number }, now = new Date()) {
  const where = { app: app || undefined, status: status || undefined };
  const [found, count, totals] = await Promise.all([
    prisma.payment.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PER_PAGE,
      take: PER_PAGE,
      include: {
        licence: { select: { id: true, email: true, keyEnd: true, keyEmailedAt: true, keyEmailError: true } },
        planSubscription: { select: { account: true, tier: true, interval: true } },
      },
    }),
    prisma.payment.count({ where }),
    totalsFor(now),
  ]);
  const rows = found.map((p) => ({ ...p, stripeUrl: p.stripePaymentIntentId ? dashboardUrl("payments", p.stripePaymentIntentId) : null }));
  return { rows, count, totals };
}

const refuse = (status: number, error: string) => Response.json({ error }, { status });

/** `api` is null when Stripe is not set up; only a refund needs it. */
export async function actOnPayment(id: string, action: "refund" | "send-key", api: StripeApi | null, send: SendKey): Promise<Response> {
  const payment = await prisma.payment.findUnique({ where: { id }, include: { licence: { select: { id: true, isRevoked: true } } } });
  if (!payment) return refuse(404, "Not found");

  if (action === "send-key") {
    const { licence } = payment;
    if (!licence) return refuse(409, "This payment has no licence");
    if (licence.isRevoked) return refuse(409, "This licence is revoked.");
    const emailed = await reissueAndSend(licence.id, send);
    if (emailed === null) return refuse(503, NO_LINKS);
    return Response.json({ ok: true, emailed });
  }

  if (payment.status === "refunded") return refuse(409, "This payment is already refunded");
  if (!payment.stripePaymentIntentId) return refuse(409, "Refund this payment in Stripe: it has no payment here to refund");
  if (!api) return refuse(503, "Payments are not set up");
  try {
    await api.refund(payment.stripePaymentIntentId);
  } catch (err) {
    const problem = err instanceof Error ? err.message : "no reason given";
    console.error(`[Stripe] Refund of payment ${id} failed:`, problem);
    return refuse(502, `Stripe did not make the refund: ${problem}`);
  }
  // The row changes when Stripe's webhook says the money has gone back
  return Response.json({ ok: true });
}

/** `api` is null when Stripe is not set up. */
export async function actOnSubscription(id: string, action: "stop-renewal" | "cancel-now", api: StripeApi | null, send: SendKey): Promise<Response> {
  const licence = await prisma.licence.findUnique({ where: { id }, select: { stripeSubscriptionId: true } });
  if (!licence) return refuse(404, "Not found");
  const subscriptionId = licence.stripeSubscriptionId;
  if (!subscriptionId) return refuse(409, "This licence has no Stripe subscription.");
  if (!api) return refuse(503, "Payments are not set up");
  try {
    await (action === "stop-renewal" ? api.stopRenewal(subscriptionId) : api.cancelNow(subscriptionId));
  } catch (err) {
    const problem = err instanceof Error ? err.message : "no reason given";
    console.error(`[Stripe] ${action} for licence ${id} failed:`, problem);
    return refuse(502, `Stripe did not make the change: ${problem}`);
  }
  // A stopped renewal is recorded when Stripe's webhook says so. A cancellation ends the licence at once.
  if (action === "cancel-now") await revoke(id, send, { renewal: "ended" });
  return Response.json({ ok: true });
}
