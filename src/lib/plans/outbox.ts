// Sends the outbox (PlanNotice) to each plan app: the newest state of each organisation, signed, retried.
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "../prisma";
import { planEnv, planEnvName } from "./api-auth";
import { signState } from "./state";

/** Answers the HTTP status, or throws when there is none (timeout, refused redirect, no connection). */
export type Post = (url: string, body: string, signature: string) => Promise<number>;

const BATCH = 50;
const FIRST_WAIT_MS = 60_000;
const LONGEST_WAIT_MS = 3_600_000;
const GIVE_UP_MS = 3 * 86_400_000;
/**
 * How long a claimed notice is left alone while it is being sent. Longer than a POST can take
 * (10 s): a run that dies while sending leaves it to be sent again after this.
 */
const CLAIM_MS = 60_000;
const SEND_TIMEOUT_MS = 10_000;
const EVERY_MS = 30_000;

export const GAVE_UP = "gave up";

/** The wait after a failed attempt: 1 minute, doubling with each attempt before it, at most 1 hour. */
export const retryWait = (attemptsBefore: number) => Math.min(FIRST_WAIT_MS * 2 ** attemptsBefore, LONGEST_WAIT_MS);

/** The app's webhook URL: https only (http too when NODE_ENV is test). Undefined, with the reason, when there is none. */
function webhookUrl(app: string): { url: string } | { missing: string } {
  const value = planEnv("PLAN_WEBHOOK_URL", app);
  if (!value) return { missing: "is not set" };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { missing: "is not a URL" };
  }
  if (url.protocol === "https:" || (url.protocol === "http:" && process.env.NODE_ENV === "test")) return { url: url.href };
  return { missing: "is not https" };
}

/** The stored state as it is sent: the same text, with `issued` the time it is sent, so that it is never too old when it arrives. */
function issue(body: string, now: Date): string {
  return JSON.stringify({ ...JSON.parse(body), issued: Math.floor(now.getTime() / 1000) });
}

interface Claimed {
  id: string;
  app: string;
  url: string;
  body: string;
  attempts: number;
}

type Row = { id: string; app: string; account: string; version: number; body: string; attempts: number; nextAttemptAt: Date; createdAt: Date };

/**
 * Takes what is to be sent, in a short transaction, so that no lock is held while apps are asked:
 * up to 50 due notices, and every unsent one of their organisations. For each organisation only
 * the highest version is sent, when it is due; the older ones are marked sent with
 * `lastError: "superseded by version N"` (the app drops older versions anyway, and the newest holds
 * all there is to know). A claimed notice is not due again for `CLAIM_MS`. Runs take this one at a
 * time (an advisory lock), so two runs never claim the same organisation's notices.
 */
async function claim(now: Date): Promise<Claimed[]> {
  const urls = new Map<string, ReturnType<typeof webhookUrl>>();
  const urlOf = (app: string) => {
    if (!urls.has(app)) urls.set(app, webhookUrl(app));
    return urls.get(app)!;
  };

  const isDue = Prisma.sql`"sentAt" IS NULL AND "nextAttemptAt" <= ${now}::timestamp AND "lastError" IS DISTINCT FROM ${GAVE_UP}`;
  // Without a URL nothing of the app's is touched: it all waits, uncounted, until there is one,
  // and it isn't taken at all, so that it never fills a run and holds up another app's.
  const apps = await prisma.$queryRaw<{ app: string }[]>(Prisma.sql`SELECT DISTINCT "app" FROM "PlanNotice" WHERE ${isDue}`);
  const ready = apps.map(({ app }) => app).filter((app) => !("missing" in urlOf(app)));

  const claimed = !ready.length ? [] : await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended('plan-outbox', 0))`);
    const due = await tx.$queryRaw<{ app: string; account: string }[]>(Prisma.sql`
      SELECT "app", "account" FROM "PlanNotice"
      WHERE ${isDue} AND "app" IN (${Prisma.join(ready)})
      ORDER BY "nextAttemptAt", "id" LIMIT ${BATCH}
      FOR UPDATE SKIP LOCKED`);

    const accounts = new Map<string, { app: string; account: string }>();
    for (const { app, account } of due) accounts.set(JSON.stringify([app, account]), { app, account });

    const out: Claimed[] = [];
    for (const { app, account } of accounts.values()) {
      const target = urlOf(app);
      if ("missing" in target) continue;

      const rows = await tx.$queryRaw<Row[]>(Prisma.sql`
        SELECT "id", "app", "account", "version", "body", "attempts", "nextAttemptAt", "createdAt" FROM "PlanNotice"
        WHERE "app" = ${app} AND "account" = ${account} AND "sentAt" IS NULL AND "lastError" IS DISTINCT FROM ${GAVE_UP}
        ORDER BY "version" DESC, "createdAt" DESC, "id" DESC
        FOR UPDATE SKIP LOCKED`);
      if (!rows.length) continue;
      const [newest, ...older] = rows;

      if (older.length) {
        await tx.planNotice.updateMany({
          where: { id: { in: older.map((row) => row.id) } },
          data: { sentAt: now, lastError: `superseded by version ${newest.version}` },
        });
      }
      if (newest.nextAttemptAt > now) continue;
      if (now.getTime() - newest.createdAt.getTime() > GIVE_UP_MS) {
        await tx.planNotice.update({ where: { id: newest.id }, data: { lastError: GAVE_UP } });
        console.warn(`[Plans] Gave up telling ${app} of ${account} version ${newest.version} after ${newest.attempts} attempts: it can read the state`);
        continue;
      }
      await tx.planNotice.update({ where: { id: newest.id }, data: { nextAttemptAt: new Date(now.getTime() + CLAIM_MS) } });
      out.push({ id: newest.id, app, url: target.url, body: newest.body, attempts: newest.attempts });
    }
    return out;
  }, { timeout: 30_000 });

  for (const [app, target] of urls) {
    if ("missing" in target) console.warn(`[Plans] Notices to ${app} wait: ${planEnvName("PLAN_WEBHOOK_URL", app)} ${target.missing}`);
  }
  return claimed;
}

/**
 * Sends what is due (see `claim`). A 2xx answer marks it sent; anything else, or no answer, is an
 * attempt: `attempts` + 1, tried again after `retryWait`, with `lastError`. A notice first written
 * more than 3 days ago is left unsent with `lastError: "gave up"` (the app can still read the state).
 * Notices for an app without a webhook URL are neither sent nor counted.
 */
export async function sendDue(now: Date, post: Post): Promise<{ sent: number; failed: number }> {
  const claimed = await claim(now);
  const results = await Promise.all(
    claimed.map(async (notice) => {
      let error: string;
      try {
        const body = issue(notice.body, now);
        const status = await post(notice.url, body, signState(body));
        if (status >= 200 && status < 300) {
          await prisma.planNotice.update({ where: { id: notice.id }, data: { sentAt: now, lastError: null } });
          return true;
        }
        error = `HTTP ${status}`;
      } catch (err) {
        // Also when it was sent but that couldn't be stored: it is sent again, and the app drops what it has
        error = err instanceof Error ? err.message : String(err);
      }
      // Unless a newer notice has superseded it meanwhile.
      await prisma.planNotice.updateMany({
        where: { id: notice.id, sentAt: null },
        data: { attempts: notice.attempts + 1, nextAttemptAt: new Date(now.getTime() + retryWait(notice.attempts)), lastError: error.slice(0, 500) },
      });
      return false;
    }),
  );
  const sent = results.filter(Boolean).length;
  return { sent, failed: results.length - sent };
}

/** The POST itself: the exact body, its signature in `X-Inzite-Signature`, no redirects, 10 s at most. */
export const postNotice: Post = async (url, body, signature) => {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Inzite-Signature": signature },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  await response.body?.cancel();
  return response.status;
};

/**
 * Sends the outbox every 30 s for as long as the server runs: each run starts 30 s after the last
 * one ended, so runs never overlap. Once per process (dev reloads included).
 */
export function startOutbox() {
  const started = globalThis as { planOutboxStarted?: boolean };
  if (started.planOutboxStarted) return;
  started.planOutboxStarted = true;

  const run = async () => {
    try {
      const { sent, failed } = await sendDue(new Date(), postNotice);
      if (failed) console.warn(`[Plans] Outbox: ${sent} sent, ${failed} failed`);
    } catch (err) {
      console.error("[Plans] Outbox run failed:", err instanceof Error ? err.message : err);
    }
    setTimeout(run, EVERY_MS).unref();
  };
  setTimeout(run, EVERY_MS).unref();
}
