import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { findLicenceApp } from "@/lib/apps";
import { verifyAdmin } from "@/lib/auth";
import { addOffer, listOffers } from "@/lib/payments/offers";
import { FIRST_PAYMENTS, MOST_USES, tidyCode } from "@/lib/payments/partner-terms";
import { prisma } from "@/lib/prisma";

const maxUses = z.number().int().min(1).max(MOST_USES), lastDay = z.iso.date().nullable();
const fresh = z.object({
  app: z.string().refine((a) => !!findLicenceApp(a)),
  note: z.string().trim().min(1).max(100),
  code: z.string().refine((c) => tidyCode(c) !== null).transform((c) => tidyCode(c)!).optional(),
  pounds: z.number().refine((n) => FIRST_PAYMENTS.some((p) => p.pounds === n)).default(1),
  maxUses: maxUses.default(1),
  lastDay: lastDay.default(null),
  renews: z.boolean().default(true),
});
const change = z.object({ id: z.string(), isActive: z.boolean().optional(), maxUses: maxUses.optional(), lastDay: lastDay.optional() });
const no = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function GET() {
  if (!(await verifyAdmin())) return no("Unauthorized", 401);
  return NextResponse.json(await listOffers());
}

export async function POST(request: NextRequest) {
  if (!(await verifyAdmin())) return no("Unauthorized", 401);
  const parsed = fresh.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return no("Please check what you entered. A code has 3 to 30 letters, numbers or hyphens.", 400);
  const { pounds, ...offer } = parsed.data;
  // A partner's code would win.
  if (offer.code && (await prisma.partner.count({ where: { code: offer.code } }))) return no("A partner has that code.", 409);
  try {
    const { id, code } = await addOffer({ ...offer, firstPence: FIRST_PAYMENTS.find((p) => p.pounds === pounds)!.pence });
    return NextResponse.json({ id, code });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return no("Another offer has that code.", 409);
    throw err;
  }
}

export async function PATCH(request: NextRequest) {
  if (!(await verifyAdmin())) return no("Unauthorized", 401);
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return no("Please check what you entered.", 400);
  const { id, ...data } = parsed.data;
  const { count } = await prisma.offer.updateMany({ where: { id }, data });
  return count ? NextResponse.json({ ok: true }) : no("Not found", 404);
}
