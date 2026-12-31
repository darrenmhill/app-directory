import { NextRequest, NextResponse } from "next/server";
import { newestRelease } from "@/lib/releases";

/** What the newest version is. The app compares and checks the signature; it says nothing about itself. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const newest = await newestRelease((await params).slug);
  return NextResponse.json({ manifest: newest?.manifest ?? null }, { headers: { "Cache-Control": "no-store" } });
}
