import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { findLicenceApp } from "@/lib/apps";
import { verifyAdmin } from "@/lib/auth";
import { DISCOUNTS, tidyCode } from "@/lib/payments/partner-terms";
import { listPartners, settle } from "@/lib/payments/partners";
import { prisma } from "@/lib/prisma";

const terms = {
  name: z.string().trim().min(1).max(100),
  discountPercent: z.number().refine((n) => (DISCOUNTS as readonly number[]).includes(n)),
  sharePercent: z.number().int().min(1).max(80),
};
const fresh = z.object({ ...terms, app: z.string().refine((a) => !!findLicenceApp(a)), code: z.string().transform((code, context) => tidyCode(code) ?? (context.addIssue({ code: "custom", message: "Not a code" }), z.NEVER)) });
const change = z.discriminatedUnion("action", [
  z.object({ action: z.literal("edit"), id: z.string(), isActive: z.boolean(), ...terms }),
  z.object({ action: z.literal("reset-payouts"), id: z.string() }),
  z.object({ action: z.literal("new-link"), id: z.string() }),
  z.object({ action: z.literal("paid"), id: z.string(), pence: z.number().int() }),
]);
const newToken = () => randomBytes(32).toString("base64url");
const no = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function GET() {
  if (!(await verifyAdmin())) return no("Unauthorized", 401);
  return NextResponse.json(await listPartners());
}

export async function POST(request: NextRequest) {
  if (!(await verifyAdmin())) return no("Unauthorized", 401);
  const parsed = fresh.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return no("Please check what you entered. A code has 3 to 30 letters, numbers or hyphens.", 400);
  if (await prisma.offer.count({ where: { code: parsed.data.code } })) return no("An offer has that code.", 409);
  try {
    const { id } = await prisma.partner.create({ data: { ...parsed.data, pageToken: newToken() } });
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return no("Another partner has that code.", 409);
    throw err;
  }
}

export async function PATCH(request: NextRequest) {
  if (!(await verifyAdmin())) return no("Unauthorized", 401);
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return no("Please check what you entered.", 400);
  if (parsed.data.action === "paid") {
    return (await settle(parsed.data.id, parsed.data.pence)) ? NextResponse.json({ ok: true }) : no("What is owed has changed. Look at the new sum, then try again.", 409);
  }
  const { action, id, ...terms } = parsed.data;
  // The old account stays in Stripe, unused.
  const data = action === "reset-payouts" ? { stripePayeeId: null, isPayeeReady: false } : action === "new-link" ? { pageToken: newToken() } : terms;
  const { count } = await prisma.partner.updateMany({ where: { id }, data });
  return count ? NextResponse.json({ ok: true }) : no("Not found", 404);
}
