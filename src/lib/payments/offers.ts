// A cheaper or free first payment by a code, for so many buyers. Nobody earns from it.
import { randomInt, randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { dayOf } from "../downloads";
import { prisma } from "../prisma";
import { tidyCode } from "./partner-terms";
import { UNDER_LOCK_LONGEST_MS, type StripeApi } from "./stripe";

// Without those that look alike
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = (maxUses: number) => `${maxUses === 1 ? "ONE" : "GO"}-${Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join("")}`;

/** Switched on, and not past its last day. */
const isRunning = (offer: { isActive: boolean; lastDay: string | null }, now: Date) => offer.isActive && (!offer.lastDay || dayOf(now) <= offer.lastDay);

/** The offer whose code this is, while it runs and not all its uses are paid for. */
export async function findOffer(code: unknown, app: string, now = new Date()) {
  const tidy = tidyCode(code);
  const offer = tidy ? await prisma.offer.findFirst({ where: { code: tidy, app }, include: { _count: { select: { payments: true, places: { where: { isPaid: true } } } } } }) : null;
  return offer && isRunning(offer, now) && Math.max(offer._count.payments, offer._count.places) < offer.maxUses ? offer : null;
}

/** How many of the oldest Checkouts are asked about to free a place, which bounds the time the lock is held. */
const TRIES = 3;

/**
 * Opens a Checkout for an offer, in one of its places. When all are taken it ends the oldest that
 * isn't paid, so that never more than `maxUses` can be. Answers its address, or null when none is
 * left or the offer has ended. `params` is given the place's ID, to keep on the subscription.
 */
export function offerCheckout(id: string, params: (place: string) => Stripe.Checkout.SessionCreateParams, api: StripeApi): Promise<string | null> {
  // They wait here and not in the database, where each would keep a connection that other visitors need.
  const mine = (queues.get(id) ?? Promise.resolve()).catch(() => {}).then(() => openCheckout(id, params, api));
  queues.set(id, mine);
  const done = () => { if (queues.get(id) === mine) queues.delete(id); };
  mine.then(done, done);
  return mine;
}
const queues = new Map<string, Promise<unknown>>();

async function openCheckout(id: string, params: (place: string) => Stripe.Checkout.SessionCreateParams, api: StripeApi): Promise<string | null> {
  return prisma.$transaction(
    async (db) => {
      // Held until the end, so that two buyers at once take turns.
      await db.$queryRaw`SELECT "id" FROM "Offer" WHERE "id" = ${id} FOR UPDATE`;
      const offer = await db.offer.findUnique({ where: { id }, include: { _count: { select: { payments: true } } } });
      if (!offer || !isRunning(offer, new Date())) return null;
      if (offer.checkoutId) {
        await db.offerPlace.create({ data: { offerId: id, checkoutId: offer.checkoutId, isPaid: offer._count.payments > 0 } });
        await db.offer.update({ where: { id }, data: { checkoutId: null } });
      }
      const places = await db.offerPlace.findMany({ where: { offerId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
      // More than one over only after the number was lowered.
      let over = places.length - offer.maxUses + 1;
      for (const place of places.filter((p) => !p.isPaid).slice(0, TRIES)) {
        if (over <= 0) break;
        if (await api.endCheckout(place.checkoutId)) {
          await db.offerPlace.delete({ where: { id: place.id } });
          over--;
        } else await db.offerPlace.update({ where: { id: place.id }, data: { isPaid: true } });
      }
      if (over > 0) return null;
      const place = randomUUID(), opened = await api.checkoutForOne(params(place));
      // If this fails the buyer never gets the address, so that Checkout can't be paid either.
      await db.offerPlace.create({ data: { id: place, offerId: id, checkoutId: opened.id } });
      return opened.url;
    },
    { maxWait: 10_000, timeout: (3 * TRIES + 1) * UNDER_LOCK_LONGEST_MS + 5_000 },
  );
}

export interface NewOffer { app: string; note: string; code?: string; firstPence: number; maxUses: number; lastDay: string | null; renews: boolean }
export const addOffer = ({ code, ...offer }: NewOffer) => prisma.offer.create({ data: { ...offer, code: code ?? newCode(offer.maxUses) } });

/** Newest first, each with who used it and when. */
export async function listOffers(now = new Date()) {
  const found = await prisma.offer.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }], include: { payments: { select: { email: true, createdAt: true }, orderBy: { createdAt: "desc" } } } });
  return found.map(({ payments, id, app, code, note, isActive, createdAt, firstPence, maxUses, lastDay, renews }) => ({
    id, app, code, note, isActive, createdAt, firstPence, maxUses, lastDay, renews, isOver: !isRunning({ isActive: true, lastDay }, now), uses: payments,
  }));
}
