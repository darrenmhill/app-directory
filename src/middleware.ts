import { NextRequest, NextResponse } from "next/server";
import { isFromAnotherSite } from "@/lib/same-site";

// The same as COOKIE_NAME in src/lib/auth.ts, which can't be used here as it brings the database with it.
const ADMIN_COOKIE = process.env.NODE_ENV === "production" ? "__Host-admin_session" : "admin_session";
const SIGN_IN = ["/admin/login", "/api/admin/login", "/api/admin/login/code", "/api/admin/login/passkey"];
// Next.js needs eval only while developing.
const EVAL = process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'";

/**
 * Only scripts that carry this answer's own number may run, and those they load, so text that gets
 * into a page is never run. Next.js reads the number from the request and puts it on its scripts.
 */
const policyFor = (nonce: string) =>
  `default-src 'self'; base-uri 'none'; object-src 'none'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${EVAL} https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; frame-ancestors 'none';`;

function addSecurityHeaders(response: NextResponse, policy: string): NextResponse {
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
  response.headers.set("Content-Security-Policy", policy);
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

// The address of a key page or a partner's page is a secret: keep it out of caches, and of the referrers that other
// sites see. Not "no-referrer": a browser then sends the Origin of the page's own form as "null", which is refused below.
function addPrivateHeaders(pathname: string, response: NextResponse): NextResponse {
  // Rewrites ignore case, so this must too
  if (/\/(key|partner)\/[^/]+\/?$/i.test(pathname)) {
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "same-origin");
  }
  if (/^\/(api\/)?admin(\/|$)/i.test(pathname)) response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const nonce = btoa(crypto.randomUUID()), policy = policyFor(nonce), headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  headers.set("x-nonce", nonce); // For scripts of our own
  const secure = (response: NextResponse) => addSecurityHeaders(response, policy);
  const next = () => secure(NextResponse.next({ request: { headers } }));

  // CSRF protection: other websites can't change anything through a visitor's browser
  if (pathname.startsWith("/api/") && isFromAnotherSite(request)) {
    return secure(
      NextResponse.json({ error: "CSRF validation failed" }, { status: 403 })
    );
  }

  // Allow the login page and the steps of signing in
  if (SIGN_IN.includes(pathname)) {
    return addPrivateHeaders(pathname, addRobotsHeader(pathname, next()));
  }

  // Protect admin routes
  if (pathname.startsWith("/admin") || pathname.startsWith("/api/admin")) {
    const token = request.cookies.get(ADMIN_COOKIE)?.value;
    if (!token) {
      if (pathname.startsWith("/api/")) {
        return secure(
          NextResponse.json({ error: "Unauthorized" }, { status: 401 })
        );
      }
      return secure(
        NextResponse.redirect(new URL("/admin/login", request.url))
      );
    }
  }

  return addPrivateHeaders(pathname, addRobotsHeader(pathname, next()));
}

export const config = {
  matcher: [
    // Uploads aren't here, as Next.js keeps the body of all that is in memory. They check for themselves.
    "/((?!_next/static|_next/image|favicon.ico|logo.svg|logo-white.svg|api/admin/releases$|api/admin/projects/[^/]+/screenshot$).*)",
  ],
};
