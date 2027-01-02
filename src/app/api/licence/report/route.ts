import { NextRequest, NextResponse } from "next/server";
import { findLicenceApp } from "@/lib/apps";
import { getClientKey } from "@/lib/client-ip";
import { updateRights } from "@/lib/licensing/updates";
import { sendEmail } from "@/lib/mail";
import { MOST_DETAILS, reportSchema, saveReport } from "@/lib/problem-reports";
import { readJson } from "@/lib/read-json";
import { SlidingLimit } from "@/lib/sliding-limit";

const perVisitor = new SlidingLimit(5, 3600_000), everyone = new SlidingLimit(60, 24 * 3600_000);
const no = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * "Report a Problem" in an app. An app can't show the security check of the website's form, so
 * only a computer with a running trial or licence may send one.
 */
export async function POST(request: NextRequest) {
  const visitor = getClientKey(request);
  // Before the body, which is large, is read.
  if (!perVisitor.hasRoom(visitor)) return no("Too many reports", 429);
  const read = await readJson(request, 2 * MOST_DETAILS + 64 * 1024);
  if (!read.ok) return no("Invalid request", read.status);
  const parsed = reportSchema.safeParse(read.body), app = findLicenceApp(parsed.data?.app);
  if (!parsed.success || !app) return no("Invalid request", 400);
  if (!(await updateRights(app.slug, request.headers.get("authorization"))).mayUpdate) return no("Needs a running trial or licence", 403);
  if (!perVisitor.allow(visitor) || !everyone.allow("all")) return no("Too many reports", 429);
  const { data } = parsed;
  await saveReport(data);
  await sendEmail(({ from, to }) => ({
    from: { name: app.name, address: from },
    to,
    replyTo: { name: data.email || app.name, address: data.email || to },
    subject: `${app.name} problem report`,
    text: `${data.text}\n\n--\n${[data.email || "No email address", data.appVersion && `Version ${data.appVersion}`, data.system].filter(Boolean).join("\n")}\nIt is in the admin panel under Support${data.details ? ", with its technical details" : ""}.`,
  })).catch((e) => console.error("[REPORT] Saved, but not emailed:", e instanceof Error ? e.message : e));
  return NextResponse.json({ ok: true });
}
