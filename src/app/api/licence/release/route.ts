import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findLicenceApp } from "@/lib/apps";
import { release } from "@/lib/licensing";
import { getClientKey } from "@/lib/client-ip";
import { readJson } from "@/lib/read-json";
import { SlidingLimit } from "@/lib/sliding-limit";

const often = new SlidingLimit(20, 60_000);

const question = z.object({ app: z.string().max(60), device: z.string().regex(/^[0-9a-f]{64}$/), key: z.string().min(1).max(80) });

export async function POST(request: NextRequest) {
  if (!often.allow(getClientKey(request))) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  const read = await readJson(request, 4096), parsed = question.safeParse(read.ok ? read.body : null);
  const app = findLicenceApp(parsed.data?.app);
  if (!parsed.success || !app) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  return NextResponse.json({ released: await release(app, parsed.data.device, parsed.data.key) });
}
