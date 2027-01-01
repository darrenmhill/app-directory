// A first payment of £1 for one person: a code that works once, and that nobody earns from.
import { randomInt } from "node:crypto";
import type Stripe from "stripe";
import { prisma } from "../prisma";
import { tidyCode } from "./partner-terms";
import { UNDER_LOCK_LONGEST_MS, type StripeApi } from "./stripe";

/** Before VAT: with the UK's 20% it is £1. */
export const firstPence = 83;

// Without those that look alike
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => `ONE-${Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join("")}`;

/** The offer whose code this is, while it is switched on and nobody has paid with it. */
export async function findOffer(code: unknown, app: string) {
  const tidy = tidyCode(code);
  return tidy ? prisma.offer.findFirst({ where: { code: tidy, app, isActive: true, payments: { none: {} } } }) : null;
}

/**
 * Opens a Checkout for an offer and ends the one before it, so that never more than one can be
 * paid. Answers its address, or null when the offer has been paid for or switched off.
 */
export async function offerCheckout(id: string, params: Stripe.Checkout.SessionCreateParams, api: StripeApi): Promise<string | null> {
  return prisma.$transaction(
    async (db) => {
      // Held until the end, so that two buyers at once take turns.
      await db.$queryRaw`SELECT "id" FROM "Offer" WHERE "id" = ${id} FOR UPDATE`;
      const offer = await db.offer.findFirst({ where: { id, isActive: true, payments: { none: {} } } });
      if (!offer || (offer.checkoutId && !(await api.endCheckout(offer.checkoutId)))) return null;
      const opened = await api.checkoutForOne(params);
      // If this fails the buyer never gets the address, so that Checkout can't be paid either.
      await db.offer.update({ where: { id }, data: { checkoutId: opened.id } });
      return opened.url;
    },
    { maxWait: 10_000, timeout: 4 * UNDER_LOCK_LONGEST_MS + 5_000 },
  );
}

export const addOffer = (app: string, note: string) => prisma.offer.create({ data: { app, note, code: newCode() } });

/** Newest first, each with who used it and when. */
export async function listOffers() {
  const found = await prisma.offer.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }], include: { payments: { select: { email: true, createdAt: true }, take: 1, orderBy: { createdAt: "asc" } } } });
  return found.map(({ payments, id, app, code, note, isActive, createdAt }) => ({ id, app, code, note, isActive, createdAt, usedBy: payments[0] ?? null }));
}
