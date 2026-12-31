import { login } from "@/lib/auth";
import { getClientKey } from "@/lib/client-ip";
import { LoginRateLimit } from "@/lib/login-rate-limit";
import { readJson } from "@/lib/read-json";
import { NextRequest, NextResponse } from "next/server";

const rateLimit = new LoginRateLimit();

export async function POST(request: NextRequest) {
  const ip = getClientKey(request);

  const retryAfter = rateLimit.retryAfter(ip);
  if (retryAfter > 0) {
    return NextResponse.json(
      { error: "Too many attempts. Please try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(retryAfter) },
      }
    );
  }

  const read = await readJson(request, 4 * 1024);
  if (!read.ok) {
    return NextResponse.json({ error: "Invalid request" }, { status: read.status });
  }

  const { username, password } = (read.body ?? {}) as Record<string, unknown>;

  if (
    typeof username !== "string" ||
    typeof password !== "string" ||
    !username ||
    !password
  ) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  const success = await login(username, password);
  if (!success) {
    rateLimit.recordFailure(ip);
    const lockedFor = rateLimit.retryAfter(ip);
    console.warn(
      `[SECURITY] Failed login attempt from IP ${ip}${lockedFor ? `, locked for ${lockedFor}s` : ""}`
    );
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  rateLimit.clear(ip);
  return NextResponse.json({ ok: true });
}
