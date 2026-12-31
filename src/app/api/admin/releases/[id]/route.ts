import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const change = z.union([z.object({ isPublished: z.boolean() }).strict(), z.object({ customNotes: z.string().trim() }).strict()]);

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 });
  if ("customNotes" in parsed.data && parsed.data.customNotes.length > 1000) return NextResponse.json({ error: "Notes can have at most 1,000 characters." }, { status: 400 });
  const { count } = await prisma.release.updateMany({ where: { id: (await params).id }, data: parsed.data });
  return count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

/** Only one that isn't out. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { count } = await prisma.release.deleteMany({ where: { id: (await params).id, isPublished: false } });
  return count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Withdraw it first." }, { status: 409 });
}
