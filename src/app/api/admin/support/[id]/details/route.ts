import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/** The technical details of a problem report, as a file. It is never shown as a page. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const found = await prisma.messageDetails.findUnique({ where: { messageId: (await params).id } });
  if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return new NextResponse(found.text, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="report-${found.createdAt.toISOString().slice(0, 16).replace(":", "")}.txt"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
