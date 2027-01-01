import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findLicenceApp } from "@/lib/apps";
import { getClientKey } from "@/lib/client-ip";
import { sendEmail } from "@/lib/mail";
import { prisma } from "@/lib/prisma";
import { readJson } from "@/lib/read-json";
import { SlidingLimit } from "@/lib/sliding-limit";
import { passesTurnstile, turnstileSecret } from "@/lib/turnstile";

const HOUR = 3600_000;
const perVisitor = new SlidingLimit(5, HOUR), everyone = new SlidingLimit(100, HOUR), emails = new SlidingLimit(30, HOUR);
// Control characters, such as line breaks, have no place in an email header.
const line = (most: number) => z.string().trim().max(most).regex(/^[^\p{Cc}]*$/u).default("");

const message = z.object({
  app: z.string().max(60),
  kind: z.enum(["support", "feedback", "problem"]),
  email: z.union([z.literal(""), z.email().max(254)]).default(""),
  name: line(100),
  text: z.string().trim().min(3).max(5000),
  appVersion: line(40),
  system: line(80),
});
const no = (error: string, status: number) => NextResponse.json({ error }, { status });

/** What customers of an app write, from its support page. */
export async function POST(request: NextRequest) {
  const read = await readJson(request, 64 * 1024);
  if (!read.ok) return no("Invalid request", read.status);
  const parsed = message.safeParse(read.body), app = findLicenceApp(parsed.data?.app);
  if (!parsed.success || !app) return no("Please check what you wrote and your email address.", 400);
  const { data } = parsed, { website, turnstileToken } = read.body as Record<string, unknown>;
  if (data.kind !== "feedback" && !data.email) return no("Please give an email address, so that we can answer.", 400);
  // People don't see this field; programs that fill in forms do.
  if (website) return NextResponse.json({ ok: true });
  if (!perVisitor.allow(getClientKey(request))) return no("That was a lot of messages. Please try again in an hour.", 429);
  const secret = turnstileSecret();
  if (secret) {
    const passed = await passesTurnstile(turnstileToken, secret).catch(() => null);
    if (!passed) return no(passed === null ? "The security check isn’t working right now. Please try again later." : "The security check didn’t pass. Please try again.", passed === null ? 503 : 403);
  }
  if (!everyone.allow("all")) return no("We are getting a lot of messages. Please try again in an hour.", 429);
  await prisma.message.create({ data });
  if (emails.allow("all")) {
    await sendEmail(({ from, to }) => ({
      from: { name: app.name, address: from },
      to,
      replyTo: { name: data.name || data.email || app.name, address: data.email || to },
      subject: `${app.name} ${data.kind}${data.name ? ` from ${data.name}` : ""}`,
      text: `${data.text}\n\n--\n${[data.name, data.email || "No email address", data.appVersion && `Version ${data.appVersion}`, data.system].filter(Boolean).join("\n")}\nIt is in the admin panel under Support.`,
    })).catch((e) => console.error("[SUPPORT] Saved, but not emailed:", e instanceof Error ? e.message : e));
  }
  return NextResponse.json({ ok: true });
}
