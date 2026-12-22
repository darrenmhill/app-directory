import { login } from "@/lib/auth";
import { LoginRateLimit } from "@/lib/login-rate-limit";
import { NextRequest, NextResponse } from "next/server";

const rateLimit = new LoginRateLimit();

function getClientIp(request: NextRequest): string {
  // Railway sets X-Real-IP to the caller's address. X-Forwarded-For isn't used,
  // because a caller can put any address at the start of it.
  return request.headers.get("x-real-ip") || "unknown";
}

export async function POST(request: NextRequest) {
  const ip = getClientIp(request);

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

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const { username, password } = body;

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
