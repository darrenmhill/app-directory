import { getClientKey } from "@/lib/client-ip";
import { contactEmail, contactSchema } from "@/lib/contact";
import { sendEmail } from "@/lib/mail";
import { prisma } from "@/lib/prisma";
import { readJson } from "@/lib/read-json";
import { SlidingLimit } from "@/lib/sliding-limit";
import { passesTurnstile, turnstileSecret } from "@/lib/turnstile";
import { NextRequest, NextResponse } from "next/server";

const HOUR = 60 * 60 * 1000;
const perVisitor = new SlidingLimit(5, HOUR);
// For messages coming from many addresses at once. Past the email limit they're
// only saved, so a flood doesn't fill the inbox or lose anyone's message.
const emails = new SlidingLimit(30, HOUR);
const everyone = new SlidingLimit(100, HOUR);
// Room for the longest message, even if every character is escaped
const MAX_BODY_BYTES = 64 * 1024;

function logFailure(what: string) {
  return (err: unknown) => {
    console.error(`[CONTACT] ${what}:`, err instanceof Error ? err.message : err);
    return null;
  };
}

export async function POST(request: NextRequest) {
  const read = await readJson(request, MAX_BODY_BYTES);
  if (!read.ok) {
    return NextResponse.json({ error: "Invalid request" }, { status: read.status });
  }

  const parsed = contactSchema.safeParse(read.body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Check your name, email address and message, then try again." },
      { status: 400 }
    );
  }

  const { website, turnstileToken } = read.body as Record<string, unknown>;

  // People can't see this field, so only bots fill it in. Look successful to them.
  if (website) return NextResponse.json({ ok: true });

  const tooMany = () =>
    NextResponse.json(
      { error: "Too many messages. Please try again in an hour." },
      { status: 429 }
    );
  if (!perVisitor.allow(getClientKey(request))) return tooMany();

  const secret = turnstileSecret();
  if (secret) {
    const passed = await passesTurnstile(turnstileToken, secret).catch(
      logFailure("Failed to run the security check")
    );
    if (passed === null) {
      return NextResponse.json(
        { error: "The security check isn't working right now. Please try again later." },
        { status: 503 }
      );
    }
    if (!passed) {
      return NextResponse.json(
        { error: "The security check didn't pass. Please try again." },
        { status: 403 }
      );
    }
  }

  // Counted after the check, so bots that fail it can't use up everyone's limit
  if (!everyone.allow("all")) return tooMany();

  // Saved first, so the message is still in the admin panel if the email fails
  const saved = await prisma.contactMessage
    .create({ data: parsed.data, select: { id: true } })
    .catch(logFailure("Failed to save"));
  const emailed =
    emails.allow("all") &&
    (await sendEmail((address) => contactEmail(parsed.data, address))
      .then(() => true)
      .catch(logFailure("Failed to send")));

  if (!saved && !emailed) {
    return NextResponse.json(
      { error: "Your message couldn't be sent. Please try again later." },
      { status: 502 }
    );
  }

  if (saved && emailed) {
    await prisma.contactMessage
      .updateMany({ where: { id: saved.id }, data: { emailed: true } })
      .catch(logFailure("Failed to record the email as sent"));
  }

  return NextResponse.json({ ok: true });
}
