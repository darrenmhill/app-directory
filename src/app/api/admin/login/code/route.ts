import { NextRequest, NextResponse } from "next/server";
import { startSession } from "@/lib/auth";
import { getClientKey } from "@/lib/client-ip";
import { readJson } from "@/lib/read-json";
import { limits } from "@/lib/sign-in/limits";
import { isTwoStep, spendCode } from "@/lib/sign-in/second-step";
import { readTicket, takeTicket } from "@/lib/sign-in/ticket";

/** The second step after the password. */
export async function POST(request: NextRequest) {
  const read = await readJson(request, 1024);
  if (!read.ok) return NextResponse.json({ error: "Invalid request" }, { status: read.status });
  if (!(await isTwoStep()) || !(await readTicket("code"))) return NextResponse.json({ error: "Please enter your password again." }, { status: 401 });

  // Counted for everyone together: whoever gets here has the password, and may have many addresses.
  const locked = limits.code.retryAfter("all");
  if (locked > 0) return NextResponse.json({ error: "Too many attempts. Please try again later." }, { status: 429, headers: { "Retry-After": String(locked) } });
  // Before the check, which waits, so that many at once are counted too.
  limits.code.recordFailure("all");
  const { code } = (read.body ?? {}) as Record<string, unknown>;
  if (typeof code !== "string" || code.length > 40 || !(await spendCode(code))) {
    console.warn(`[SECURITY] The right password but a wrong code, from IP ${getClientKey(request)}`);
    return NextResponse.json({ error: "That code isn’t right, or was used already." }, { status: 401 });
  }
  if (!(await takeTicket("code"))) return NextResponse.json({ error: "Please enter your password again." }, { status: 401 });
  limits.code.clear("all");
  await startSession();
  return NextResponse.json({ ok: true });
}
