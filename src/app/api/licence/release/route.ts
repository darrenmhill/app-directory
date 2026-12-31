import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findApp } from "@/lib/apps";
import { release } from "@/lib/licensing";
import { clientIp, isTooOften } from "@/lib/rate-limit";

const question = z.object({ app: z.string().max(60), device: z.string().regex(/^[0-9a-f]{64}$/), key: z.string().min(1).max(80) });

export async function POST(request: NextRequest) {
  if (isTooOften(`release ${clientIp(request)}`, 20, 60)) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  const parsed = question.safeParse(await request.json().catch(() => null));
  const app = findApp(parsed.data?.app);
  if (!parsed.success || !app) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  return NextResponse.json({ released: await release(app, parsed.data.device, parsed.data.key) });
}
