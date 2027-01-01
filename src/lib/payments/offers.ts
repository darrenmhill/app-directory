// A first payment of £1 for one person: a code that works once, and that nobody earns from.
import { randomInt } from "node:crypto";
import { prisma } from "../prisma";
import { tidyCode } from "./partner-terms";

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

export const addOffer = (app: string, note: string) => prisma.offer.create({ data: { app, note, code: newCode() } });

/** Newest first, each with who used it and when. */
export async function listOffers() {
  const found = await prisma.offer.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }], include: { payments: { select: { email: true, createdAt: true }, take: 1, orderBy: { createdAt: "asc" } } } });
  return found.map(({ payments, ...offer }) => ({ ...offer, usedBy: payments[0] ?? null }));
}
