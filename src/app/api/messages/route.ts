import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findApp } from "@/lib/apps";
import { prisma } from "@/lib/prisma";
import { clientIp, isTooOften } from "@/lib/rate-limit";

const message = z.object({
  app: z.string().max(60),
  kind: z.enum(["support", "feedback", "problem"]),
  email: z.union([z.literal(""), z.email().max(254)]).default(""),
  name: z.string().trim().max(120).default(""),
  text: z.string().trim().min(3).max(5000),
  appVersion: z.string().max(40).default(""),
  system: z.string().max(80).default(""),
  // People don't see this field; programs that fill in forms do.
  website: z.string().max(200).default(""),
});

export async function POST(request: NextRequest) {
  const parsed = message.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !findApp(parsed.data.app)) return NextResponse.json({ error: "Please check what you wrote and your email address." }, { status: 400 });
  const { website, ...data } = parsed.data;
  if (data.kind !== "feedback" && !data.email) return NextResponse.json({ error: "Please give an email address, so that we can answer." }, { status: 400 });
  if (website) return NextResponse.json({ ok: true });
  if (isTooOften(`message ${clientIp(request)}`, 5, 3600)) return NextResponse.json({ error: "That was a lot of messages. Please try again in an hour." }, { status: 429 });
  await prisma.message.create({ data });
  return NextResponse.json({ ok: true });
}
