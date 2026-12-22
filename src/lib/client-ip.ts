import type { NextRequest } from "next/server";

export function getClientIp(request: NextRequest): string {
  // Railway sets X-Real-IP to the caller's address. X-Forwarded-For isn't used,
  // because a caller can put any address at the start of it.
  return request.headers.get("x-real-ip") || "unknown";
}
