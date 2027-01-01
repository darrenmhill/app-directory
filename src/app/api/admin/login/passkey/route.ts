import { NextRequest, NextResponse } from "next/server";
import { startSession } from "@/lib/auth";
import { getClientKey } from "@/lib/client-ip";
import { prisma } from "@/lib/prisma";
import { readJson } from "@/lib/read-json";
import { limits } from "@/lib/sign-in/limits";
import { askForPasskey, checkPasskey } from "@/lib/sign-in/passkeys";
import { isTwoStep } from "@/lib/sign-in/second-step";

const isOffered = async () => (await isTwoStep()) && (await prisma.adminPasskey.count()) > 0;

/** Whether the login page should offer it. */
export async function GET() {
  return NextResponse.json({ isOffered: await isOffered() });
}

/** Without a response it asks the question, and with one it checks the answer. */
export async function POST(request: NextRequest) {
  const ip = getClientKey(request);
  const read = await readJson(request, 16 * 1024);
  if (!read.ok) return NextResponse.json({ error: "Invalid request" }, { status: read.status });
  if (!(await isOffered())) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const locked = limits.passkey.retryAfter(ip);
  if (locked > 0) return NextResponse.json({ error: "Too many attempts. Please try again later." }, { status: 429, headers: { "Retry-After": String(locked) } });

  const { response } = (read.body ?? {}) as Record<string, unknown>;
  if (response === undefined) return NextResponse.json({ options: await askForPasskey() });
  limits.passkey.recordFailure(ip);
  if (!(await checkPasskey(response))) return NextResponse.json({ error: "That passkey didn’t work." }, { status: 401 });
  limits.passkey.clear(ip);
  await startSession();
  return NextResponse.json({ ok: true });
}
