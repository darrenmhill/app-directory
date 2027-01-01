import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isAdminPassword, startSession } from "@/lib/auth";
import { getClientKey } from "@/lib/client-ip";
import { readJson } from "@/lib/read-json";
import { attempt, limits } from "@/lib/sign-in/limits";
import { isTwoStep } from "@/lib/sign-in/second-step";
import { giveTicket } from "@/lib/sign-in/ticket";

export async function POST(request: NextRequest) {
  const ip = getClientKey(request);
  const read = await readJson(request, 4 * 1024);
  if (!read.ok) return NextResponse.json({ error: "Invalid request" }, { status: read.status });

  const { username, password } = (read.body ?? {}) as Record<string, unknown>;
  const isRight = attempt(limits.password, ip, () => typeof username === "string" && typeof password === "string" && isAdminPassword(username, password));
  if (typeof isRight === "number") {
    return NextResponse.json({ error: "Too many attempts. Please try again later." }, { status: 429, headers: { "Retry-After": String(isRight) } });
  }
  if (!isRight) {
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
