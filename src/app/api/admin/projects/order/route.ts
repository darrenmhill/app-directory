import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/** The ids of the projects as they should stand, the first at the front. */
export async function PUT(request: NextRequest) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = z.object({ ids: z.array(z.string().max(60)).max(5000) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 });
  await prisma.$transaction(parsed.data.ids.map((id, i) => prisma.project.updateMany({ where: { id }, data: { displayOrder: i + 1 } })));
  return NextResponse.json({ ok: true });
}
