import { NextRequest, NextResponse } from "next/server";
import { newestRelease } from "@/lib/releases";

/**
 * What the newest version is. The app compares and checks the signature of the manifest.
 * The notes written in the admin panel are not signed; the app shows them only for the same build.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const newest = await newestRelease((await params).slug);
  return NextResponse.json(
    { manifest: newest?.manifest ?? null, build: newest?.build ?? null, notes: newest?.customNotes || null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
