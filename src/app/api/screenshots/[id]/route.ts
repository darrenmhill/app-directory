import { verifyAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const project = await prisma.project.findUnique({
    where: { id },
    select: { isExcluded: true, screenshotData: request.method !== "HEAD", screenshotMime: true, updatedAt: true },
  });

  // The admin area shows those of hidden projects too.
  if (!project?.screenshotMime || (project.isExcluded && !(await verifyAdmin()))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // URLs are versioned with ?v=<updatedAt>, so cached responses are never stale:
  // a new upload bumps updatedAt and produces a new URL. Requests without ?v
  // (or with an old ?v) must revalidate so replaced screenshots show immediately.
  const versioned = request.nextUrl.searchParams.get("v") === String(project.updatedAt.getTime());

  return new NextResponse(project.screenshotData ?? null, {
    headers: {
      "Content-Type": project.screenshotMime,
      "Cache-Control": project.isExcluded ? "private, no-store" : versioned ? "public, max-age=31536000, immutable" : "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
    },
  });
}
