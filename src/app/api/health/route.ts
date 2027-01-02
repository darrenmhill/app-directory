import { NextResponse } from "next/server";
import { health, type Health } from "@/lib/health";

export const dynamic = "force-dynamic";

// Asking often costs the database nothing.
let last: { at: number; answer: Promise<Health> } | undefined;

export async function GET() {
  const at = Date.now();
  if (!last || at - last.at > 5000) last = { at, answer: health() };
  const now = await last.answer;
  return NextResponse.json(now, { status: now.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
