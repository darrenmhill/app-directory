// Who may call the plan API: a plan app's own server, with the app's secret. No cookies are read.
import { createHash, timingSafeEqual } from "node:crypto";
import { findApp, type AppInfo } from "../apps";
import { readJson } from "../read-json";
import { SlidingLimit } from "../sliding-limit";

const MAX_BODY_BYTES = 8_192;

type PlanVariable = "PLAN_SECRET" | "PLAN_APP_ORIGIN" | "PLAN_WEBHOOK_URL";
/** The name of the app's own variable: `<name>_<SLUG>`. */
export const planEnvName = (name: PlanVariable, slug: string) => `${name}_${slug.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
export const planEnv = (name: PlanVariable, slug: string) => process.env[planEnvName(name, slug)];

export const refuse = (status: number, error: string) => Response.json({ error }, { status });

/** An organisation's ID in the app. */
export const ACCOUNT_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * 60 requests a minute per app, across all of its plan API endpoints. Kept on globalThis so that
 * every route shares it, however the routes are bundled.
 */
export const planApiLimit: SlidingLimit = ((globalThis as { planApiLimit?: SlidingLimit }).planApiLimit ??= new SlidingLimit(60, 60_000));

const digest = (value: string) => createHash("sha256").update(value).digest();

/** The app, when the request comes from its own server, or the answer that refuses it. Reads no body. */
export async function planCaller(request: Request, slug: string, limit: SlidingLimit): Promise<AppInfo | Response> {
  const app = findApp(slug);
  if (app?.kind !== "plan") return refuse(404, "not_found");

  const secret = planEnv("PLAN_SECRET", app.slug);
  if (!secret) return refuse(503, "not_on_sale");

  const given = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  // Digests are always the same length, so the comparison tells nothing about the secret.
  if (!given || !timingSafeEqual(digest(given), digest(secret))) return refuse(401, "unauthorized");

  // Counted only with the right secret, so that nobody else can use up the app's requests.
  if (!limit.allow(app.slug)) return refuse(429, "busy");
  return app;
}

/** The app and what it sent, or the answer that refuses the request. */
export async function planRequest(request: Request, slug: string, limit: SlidingLimit): Promise<{ app: AppInfo; body: unknown } | Response> {
  const app = await planCaller(request, slug, limit);
  if (app instanceof Response) return app;
  const read = await readJson(request, MAX_BODY_BYTES);
  return read.ok ? { app, body: read.body } : refuse(read.status, "bad_request");
}
