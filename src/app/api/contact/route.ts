import { getClientIp } from "@/lib/client-ip";
import { contactEmail, contactSchema } from "@/lib/contact";
import { SlidingLimit } from "@/lib/sliding-limit";
import { NextRequest, NextResponse } from "next/server";
import nodemailer from "nodemailer";

const HOUR = 60 * 60 * 1000;
const perVisitor = new SlidingLimit(5, HOUR);
// Protects the mailbox if messages come from many addresses at once
const everyone = new SlidingLimit(50, HOUR);

export async function POST(request: NextRequest) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const parsed = contactSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Check your name, email address and message, then try again." },
      { status: 400 }
    );
  }

  // People can't see this field, so only bots fill it in. Look successful to them.
  if (body.website) return NextResponse.json({ ok: true });

  if (!perVisitor.allow(getClientIp(request)) || !everyone.allow("all")) {
    return NextResponse.json(
      { error: "Too many messages. Please try again in an hour." },
      { status: 429 }
    );
  }

  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, CONTACT_EMAIL } = process.env;
  const failed = NextResponse.json(
    { error: "Your message couldn't be sent. Please try again later." },
    { status: 502 }
  );

  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASSWORD || !CONTACT_EMAIL) {
    console.error("[CONTACT] Not sent: the SMTP_* and CONTACT_EMAIL variables aren't all set");
    return failed;
  }

  const port = Number(SMTP_PORT) || 587;
  try {
    await nodemailer
      .createTransport({
        host: SMTP_HOST,
        port,
        secure: port === 465,
        // Never send the password unencrypted, except to a test server on this machine
        requireTLS: SMTP_HOST !== "127.0.0.1",
        auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      })
      .sendMail(contactEmail(parsed.data, { from: SMTP_USER, to: CONTACT_EMAIL }));
  } catch (err) {
    console.error("[CONTACT] Failed to send:", err instanceof Error ? err.message : err);
    return failed;
  }

  return NextResponse.json({ ok: true });
}
