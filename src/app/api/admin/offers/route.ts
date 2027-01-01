import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findLicenceApp } from "@/lib/apps";
import { verifyAdmin } from "@/lib/auth";
import { addOffer, listOffers } from "@/lib/payments/offers";
import { prisma } from "@/lib/prisma";

const fresh = z.object({ app: z.string().refine((a) => !!findLicenceApp(a)), note: z.string().trim().min(1).max(100) });
const change = z.object({ id: z.string(), isActive: z.boolean() });
const no = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function GET() {
  if (!(await verifyAdmin())) return no("Unauthorized", 401);
  return NextResponse.json(await listOffers());
}

export async function POST(request: NextRequest) {
  if (!(await verifyAdmin())) return no("Unauthorized", 401);
  const parsed = fresh.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return no("Say who it is for.", 400);
  const { id, code } = await addOffer(parsed.data.app, parsed.data.note);
  return NextResponse.json({ id, code });
}

export async function PATCH(request: NextRequest) {
  if (!(await verifyAdmin())) return no("Unauthorized", 401);
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return no("Please check what you entered.", 400);
  const { count } = await prisma.offer.updateMany({ where: { id: parsed.data.id }, data: { isActive: parsed.data.isActive } });
  return count ? NextResponse.json({ ok: true }) : no("Not found", 404);
}
