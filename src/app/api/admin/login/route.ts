import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isAdminPassword, startSession } from "@/lib/auth";
import { getClientKey } from "@/lib/client-ip";
import { readJson } from "@/lib/read-json";
import { attempt, limits } from "@/lib/sign-in/limits";
import { isTwoStep } from "@/lib/sign-in/second-step";
import { passesTurnstile } from "@/lib/turnstile";
import { giveTicket } from "@/lib/sign-in/ticket";

export async function POST(request: NextRequest) {
  const ip = getClientKey(request);
  const read = await readJson(request, 4 * 1024);
  if (!read.ok) return NextResponse.json({ error: "Invalid request" }, { status: read.status });

  const { username, password, turnstileToken } = (read.body ?? {}) as Record<string, unknown>;
  // With wrong passwords coming from everywhere, only people may go on trying.
  const siteKey = process.env.TURNSTILE_SITE_KEY, secret = siteKey && process.env.TURNSTILE_SECRET_KEY;
  const isPerson = !!secret && !limits.everyone.hasRoom("all") && (await passesTurnstile(turnstileToken, secret).catch((err) => (console.error("[SECURITY] The bot check for the login failed:", err instanceof Error ? err.message : err), false)));
  // Looked at again after that wait, and nothing below waits before the try is counted.
  if (secret && !isPerson && !limits.everyone.hasRoom("all")) {
    return NextResponse.json({ error: "Please pass the check below, then sign in again.", siteKey }, { status: 403 });
  }
  const isRight = attempt(limits.password, ip, () => typeof username === "string" && typeof password === "string" && isAdminPassword(username, password));
  if (typeof isRight === "number") {
    return NextResponse.json({ error: "Too many attempts. Please try again later." }, { status: 429, headers: { "Retry-After": String(isRight) } });
  }
  if (!isRight) {
    limits.everyone.allow("all");
    console.warn(`[SECURITY] Failed login attempt from IP ${ip}`);
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }
  if (await isTwoStep()) {
    await giveTicket("code", randomBytes(16).toString("hex"));
    return NextResponse.json({ step: "code" });
  }
  await startSession();
  return NextResponse.json({ ok: true });
}
