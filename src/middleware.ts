import { NextRequest, NextResponse } from "next/server";
import { onHost } from "@/lib/apps";

function addSecurityHeaders(response: NextResponse): NextResponse {
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-XSS-Protection", "1; mode=block");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if (process.env.NODE_ENV === "production") {
    response.headers.set(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains"
    );
  }
  response.headers.set(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://api.microlink.io; connect-src 'self'; font-src 'self'; frame-ancestors 'none';"
  );
  return response;
}

function addRobotsHeader(pathname: string, response: NextResponse): NextResponse {
  // Keep admin and API surfaces out of search indexes (screenshots stay
  // indexable so project images can appear in image search)
  if (
    (pathname.startsWith("/admin") || pathname.startsWith("/api")) &&
    !pathname.startsWith("/api/screenshots")
  ) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const place = onHost(request.headers.get("host"), pathname);
  if (place && "rewrite" in place) {
    const url = request.nextUrl.clone(), headers = new Headers(request.headers);
    url.pathname = place.rewrite;
    // The host itself can get lost on the way to the page.
    headers.set("x-app-host", headers.get("host") ?? "");
    return addSecurityHeaders(NextResponse.rewrite(url, { request: { headers } }));
  }
  if (place) {
    const url = new URL(place.redirect + request.nextUrl.search, `https://${request.headers.get("host")}`);
    return addSecurityHeaders(NextResponse.redirect(url, 308));
  }

  // Allow the login page and login API
  if (pathname === "/admin/login" || pathname === "/api/admin/login") {
    return addRobotsHeader(pathname, addSecurityHeaders(NextResponse.next()));
  }

  // Protect admin routes
  if (pathname.startsWith("/admin") || pathname.startsWith("/api/admin")) {
    const token = request.cookies.get("admin_session")?.value;
    if (!token) {
      if (pathname.startsWith("/api/")) {
        return addSecurityHeaders(
          NextResponse.json({ error: "Unauthorized" }, { status: 401 })
        );
      }
      return addSecurityHeaders(
        NextResponse.redirect(new URL("/admin/login", request.url))
      );
    }

    // CSRF protection for state-changing requests
    if (["POST", "PATCH", "PUT", "DELETE"].includes(request.method)) {
      const origin = request.headers.get("origin");
      const host = request.headers.get("host");
      if (origin && host) {
        const originHost = new URL(origin).host;
        if (originHost !== host) {
          return addSecurityHeaders(
            NextResponse.json({ error: "CSRF validation failed" }, { status: 403 })
          );
        }
      }
    }
  }

  return addRobotsHeader(pathname, addSecurityHeaders(NextResponse.next()));
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|logo.svg|logo-white.svg).*)",
  ],
};
