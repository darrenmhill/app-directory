import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { deleteOldDetails } from "@/lib/problem-reports";

export async function GET(request: NextRequest) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await deleteOldDetails();
  const q = request.nextUrl.searchParams;
  const messages = await prisma.message.findMany({
    where: { app: q.get("app") || undefined, status: q.get("status") || undefined, kind: q.get("kind") || undefined },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { details: { select: { size: true } } },
  });
  return NextResponse.json(messages);
}
