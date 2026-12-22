import { verifyAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";

const PAGE_SIZE = 200;

export async function GET() {
  if (!(await verifyAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [messages, total] = await Promise.all([
    prisma.contactMessage.findMany({ orderBy: { createdAt: "desc" }, take: PAGE_SIZE }),
    prisma.contactMessage.count(),
  ]);

  return NextResponse.json(
    { messages, total },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
