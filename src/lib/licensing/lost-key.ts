// "I lost my key": emails a one-time link for each licence an address has. The answer never
// says whether it has any.
import { NextResponse } from "next/server";
import { z } from "zod";
import { appUrl, findApp } from "@/lib/apps";
import { getClientKey } from "@/lib/client-ip";
import type { Mailer } from "@/lib/payments/key-email";
import { prisma } from "@/lib/prisma";
import { readJson } from "@/lib/read-json";
import type { SlidingLimit } from "@/lib/sliding-limit";
import { passesTurnstile } from "@/lib/turnstile";
import { hasLinkSecret, LOST_HOURS, makeLink } from "./key-link";

const address = z.string().trim().toLowerCase().max(254).pipe(z.email());
const no = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function requestLostKey(
  request: Request,
  { send, perEmail, perVisitor, turnstileSecret }: { send: Mailer; perEmail: SlidingLimit; perVisitor: SlidingLimit; turnstileSecret?: string },
): Promise<Response> {
  const read = await readJson(request, 16 * 1024);
  if (!read.ok) return no("Invalid request", read.status);
  const { email, turnstileToken } = (read.body ?? {}) as Record<string, unknown>;
  const parsed = address.safeParse(email);
  if (!parsed.success) return no("Check your email address, then try again.", 400);
  if (!hasLinkSecret()) return no("This is not available right now.", 503);
  if (!perVisitor.allow(getClientKey(request))) return no("Too many requests. Please try again in an hour.", 429);
  if (turnstileSecret) {
    const passed = await passesTurnstile(turnstileToken, turnstileSecret).catch((err) => {
      console.error("[Licence] Failed to run the security check:", err instanceof Error ? err.message : err);
      return null;
    });
    if (passed === null) return no("The security check isn't working right now. Please try again later.", 503);
    if (!passed) return no("The security check didn't pass. Please try again.", 400);
  }
  // Counted after the check, so that bots that fail it can't use up someone's limit.
  // Not waited for: how long it takes would show whether the address has a licence.
  if (perEmail.allow(parsed.data)) {
    void sendLinks(parsed.data, send).catch((err) => {
      console.error("[Licence] No lost-key email:", err instanceof Error ? err.message : err);
    });
  }
  return NextResponse.json({ ok: true });
}

async function sendLinks(email: string, send: Mailer) {
  const found = await prisma.licence.findMany({
    where: { email: { equals: email, mode: "insensitive" }, isRevoked: false, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "asc" },
  });
  // The database reads "_" in the address as any character, so compare again.
  const licences = found.flatMap((licence) => {
    const app = findApp(licence.app);
    return app && licence.email.toLowerCase() === email ? [{ ...licence, app }] : [];
  });
  if (!licences.length) return;

  const names = [...new Set(licences.map((l) => l.app.name))].join(" and ");
  const lines: string[] = [];
  for (const { id, app, keyEnd } of licences) {
    lines.push(`${app.name}, key ending in ${keyEnd}: ${appUrl(app)}/key/${await makeLink(id, "lost")}`);
  }
  const intro = `Someone asked for a new ${names} key. If it was you, open the link for your licence within ${LOST_HOURS} hour. If it was not you, ignore this email; nothing changes.`;
  await send(licences[0].email, { subject: `Your new ${names} key link`, text: `${intro}\n\n${lines.join("\n")}` });
}
