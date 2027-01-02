import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findLicenceApp } from "@/lib/apps";
import { withTerms } from "@/lib/apps/terms";
import { check } from "@/lib/licensing";
import { getClientKey } from "@/lib/client-ip";
import { reportTrouble } from "@/lib/health";
import { readJson } from "@/lib/read-json";
import { SlidingLimit } from "@/lib/sliding-limit";

const often = new SlidingLimit(60, 60_000);

// Enough for a school or an office behind one address, and too few to fill the database.
const newTrials = new SlidingLimit(30, 24 * 3600_000);

const question = z.object({
  app: z.string().max(60),
  device: z.string().regex(/^[0-9a-f]{64}$/),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  key: z.string().max(80).optional(),
  version: z.string().max(40).optional(),
});

export async function POST(request: NextRequest) {
  const visitor = getClientKey(request);
  if (!often.allow(visitor)) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  const read = await readJson(request, 4096), parsed = question.safeParse(read.ok ? read.body : null);
  const app = findLicenceApp(parsed.data?.app);
  if (!parsed.success || !app) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  let answer;
  try {
    answer = await check({ ...parsed.data, app: await withTerms(app) }, new Date(), () => newTrials.allow(visitor));
  } catch (e) {
    reportTrouble("Licences can’t be checked", e);
    return NextResponse.json({ error: "Try again later" }, { status: 503 });
  }
  if (!answer) return NextResponse.json({ error: "Too many new trials" }, { status: 429 });
  return NextResponse.json(answer, { headers: { "Cache-Control": "no-store" } });
}
