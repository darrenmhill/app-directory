// Partners' codes, and what their sales have earned them. A share is set at checkout, before
// VAT, and kept on the first payment; see docs/superpowers/specs/2027-01-01-partner-codes-design.md.
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "../prisma";
import { isToken } from "./bought";
import { tidyCode } from "./partner-terms";

/** After a sale, before its share is owed: time for a refund. */
export const WAIT_DAYS = 30;

/** The partner whose code this is, while it is switched on. A code works for one app only. */
export async function findPartner(code: unknown, app: string) {
  const tidy = tidyCode(code);
  return tidy ? prisma.partner.findFirst({ where: { code: tidy, app, isActive: true } }) : null;
}

export async function partnerByToken(token: string) {
  return isToken(token) ? prisma.partner.findUnique({ where: { pageToken: token } }) : null;
}

interface Sale { amountPence: number; refundedPence: number; partnerSharePence: number | null; partnerPaidPence: number | null; createdAt: Date }

/** What is left of a share after refunds. */
function shareOf({ amountPence, refundedPence, partnerSharePence }: Sale): number {
  return amountPence > 0 ? Math.round(((partnerSharePence ?? 0) * (amountPence - refundedPence)) / amountPence) : 0;
}
const isDue = (sale: Sale, now: Date) => sale.partnerPaidPence !== null || now.getTime() - sale.createdAt.getTime() >= WAIT_DAYS * 86400_000;

export interface Statement {
  /** Not counting those refunded in full. */
  sales: number;
  waitingPence: number;
  /** Below nothing when refunds came after the share was paid: that comes off what is owed next. */
  owedPence: number;
  paidPence: number;
  /** Newest first. */
  months: { month: string; sales: number; earnedPence: number }[];
}

function add(sales: Sale[], now: Date): Statement {
  const told = { sales: 0, waitingPence: 0, owedPence: 0, paidPence: 0 };
  const months = new Map<string, { sales: number; earnedPence: number }>();
  for (const sale of sales) {
    const share = shareOf(sale), paid = sale.partnerPaidPence ?? 0, isSale = sale.refundedPence < sale.amountPence ? 1 : 0;
    told.sales += isSale;
    told.paidPence += paid;
    if (isDue(sale, now)) told.owedPence += share - paid;
    else told.waitingPence += share;
    const name = sale.createdAt.toISOString().slice(0, 7), month = months.get(name) ?? { sales: 0, earnedPence: 0 };
    months.set(name, { sales: month.sales + isSale, earnedPence: month.earnedPence + share });
  }
  return { ...told, months: [...months].sort(([a], [b]) => b.localeCompare(a)).map(([month, sums]) => ({ month, ...sums })) };
}

const fields = { id: true, amountPence: true, refundedPence: true, partnerSharePence: true, partnerPaidPence: true, createdAt: true } as const;

export async function statement(partnerId: string, now = new Date()): Promise<Statement> {
  return add(await prisma.payment.findMany({ where: { partnerId }, select: fields }), now);
}

/** Every partner with what they are owed, by name. */
export async function listPartners(now = new Date()) {
  const found = await prisma.partner.findMany({ orderBy: [{ name: "asc" }, { id: "asc" }], include: { payments: { select: fields } } });
  return found.map(({ payments, ...partner }) => ({ ...partner, ...add(payments, now) }));
}

/** Notes that everything owed was paid. False, with nothing changed, unless that is exactly this sum. */
export async function settle(partnerId: string, pence: number, now = new Date()): Promise<boolean> {
  return prisma.$transaction(async (db) => {
    // Held until the end, so that two clicks can't both count.
    await db.$queryRaw(Prisma.sql`SELECT "id" FROM "Partner" WHERE "id" = ${partnerId} FOR UPDATE`);
    const sales = await db.payment.findMany({ where: { partnerId }, select: fields });
    if (pence <= 0 || add(sales, now).owedPence !== pence) return false;
    for (const sale of sales) {
      const share = shareOf(sale);
      if (isDue(sale, now) && sale.partnerPaidPence !== share) await db.payment.update({ where: { id: sale.id }, data: { partnerPaidPence: share } });
    }
    return true;
  });
}
