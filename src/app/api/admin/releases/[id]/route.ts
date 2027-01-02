import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { giveBackRoom } from "@/lib/releases";

const change = z.union([z.object({ isPublished: z.boolean() }).strict(), z.object({ isBeta: z.boolean() }).strict(), z.object({ customNotes: z.string().trim() }).strict()]);

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 });
  if ("customNotes" in parsed.data && parsed.data.customNotes.length > 1000) return NextResponse.json({ error: "Notes can have at most 1,000 characters." }, { status: 400 });
  const { id } = await params;
  if ("isBeta" in parsed.data) {
    const { count } = await prisma.release.updateMany({ where: { id, isPublished: false }, data: parsed.data });
    return count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Only a release that isn’t out can be a beta." }, { status: 409 });
  }
  // Out for everyone or withdrawn from everyone: either way no beta any more.
  const data = "isPublished" in parsed.data ? { ...parsed.data, isBeta: false } : parsed.data;
  const { count } = await prisma.release.updateMany({ where: { id }, data });
  return count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

/** Only one that isn't out. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { count } = await prisma.release.deleteMany({ where: { id: (await params).id, isPublished: false, isBeta: false } });
  if (count) await giveBackRoom();
  return count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Withdraw it first." }, { status: 409 });
}
