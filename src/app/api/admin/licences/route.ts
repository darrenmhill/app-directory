import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findLicenceApp, licenceApps } from "@/lib/apps";
import { withTerms } from "@/lib/apps/terms";
import { verifyAdmin } from "@/lib/auth";
import { issue } from "@/lib/licensing";
import { tidyKey } from "@/lib/licensing/keys";
import { nextPrice } from "@/lib/payments/renewal-price";
import { prisma } from "@/lib/prisma";

const order = z.object({
  app: z.string().refine((a) => !!findLicenceApp(a)),
  email: z.email().max(254),
  name: z.string().trim().max(120).default(""),
  days: z.number().int().min(1).max(3660).optional(),
  maxDevices: z.number().int().min(1).max(50).optional(),
  note: z.string().max(2000).default(""),
});

export async function GET(request: NextRequest) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { searchParams } = request.nextUrl;
  const app = searchParams.get("app") || undefined, search = (searchParams.get("search") ?? "").trim();
  const licences = await prisma.licence.findMany({
    where: {
      app,
      ...(search
        ? { OR: [{ email: { contains: search, mode: "insensitive" } }, { name: { contains: search, mode: "insensitive" } }, { keyEnd: tidyKey(search).slice(-5) }] }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 200,
    omit: { keyHash: true },
    include: { activations: { orderBy: { lastSeen: "desc" } }, _count: { select: { moves: true } } },
  });
  const terms = new Map(await Promise.all(licenceApps().map(async (a) => [a.slug, await withTerms(a)] as const)));
  return NextResponse.json(licences.map((l) => {
    const of = terms.get(l.app);
    return { ...l, nextPrice: of ? nextPrice(l, of) : null };
  }));
}

export async function POST(request: NextRequest) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = order.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Please check the email address and the numbers." }, { status: 400 });
  return NextResponse.json(await issue(parsed.data));
}
