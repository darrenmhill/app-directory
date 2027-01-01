import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/auth";
import { downloaders } from "@/lib/downloaders";
import { prisma } from "@/lib/prisma";

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await downloaders());
}

export async function DELETE(request: NextRequest) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== "string") return NextResponse.json({ error: "Which one?" }, { status: 400 });
  await prisma.downloader.deleteMany({ where: { id: body.id } });
  return NextResponse.json({ ok: true });
}
