import { turnstileSecret } from "@/lib/turnstile";
import { findLicenceApp } from "@/lib/apps";
import { requestLostKey } from "@/lib/licensing/lost-key";
import { mailer } from "@/lib/payments/key-email";
import { SlidingLimit } from "@/lib/sliding-limit";

const HOUR = 3600_000;
const perEmail = new SlidingLimit(3, HOUR), perVisitor = new SlidingLimit(3, HOUR);

/** Where the support page's "Find your licence" form goes. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!findLicenceApp((await params).slug)) return Response.json({ error: "There is no such app." }, { status: 404 });
  return requestLostKey(request, { send: mailer, perEmail, perVisitor, turnstileSecret: turnstileSecret() });
}
