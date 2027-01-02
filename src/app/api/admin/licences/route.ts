import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findLicenceApp } from "@/lib/apps";
import { verifyAdmin } from "@/lib/auth";
import { issue } from "@/lib/licensing";
import { tidyKey } from "@/lib/licensing/keys";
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
  return NextResponse.json(licences);
}

export async function POST(request: NextRequest) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = order.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Please check the email address and the numbers." }, { status: 400 });
  return NextResponse.json(await issue(parsed.data));
}
