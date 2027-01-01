import { NextRequest, NextResponse } from "next/server";
import { renderSVG } from "uqr";
import { z } from "zod";
import { isAdminPassword, startSession, verifyAdmin } from "@/lib/auth";
import { getClientKey } from "@/lib/client-ip";
import { readJson } from "@/lib/read-json";
import { attempt, limits } from "@/lib/sign-in/limits";
import { finishAdding, startAdding } from "@/lib/sign-in/passkeys";
import { endAllSessions, finishApp, removeMethod, replaceRecoveryCodes, signInSettings, startApp, switchOff, switchOn } from "@/lib/sign-in/second-step";
import { totpLink } from "@/lib/sign-in/totp";

const password = z.string().max(1000);
const asked = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["app-start", "app-remove", "passkey-start", "on", "off", "recovery-codes", "sign-out-everywhere"]), password }),
  z.object({ action: z.literal("app-finish"), password, code: z.string().max(20) }),
  z.object({ action: z.literal("passkey-finish"), password, name: z.string().trim().min(1).max(60), response: z.unknown() }),
  z.object({ action: z.literal("passkey-remove"), password, id: z.string().max(2000) }),
]);
const ok = (body: object = { ok: true }) => NextResponse.json(body);
const no = (error: string, status: number) => NextResponse.json({ error }, { status });
const LAST = "This is your last second step. Switch two-step sign-in off first.";

export async function GET() {
  if (!(await verifyAdmin())) return no("Unauthorized", 401);
  return ok(await signInSettings());
}

/** Every change needs the password again, so that a borrowed browser or a copied cookie can't make one. */
export async function POST(request: NextRequest) {
  if (!(await verifyAdmin())) return no("Unauthorized", 401);
  const read = await readJson(request, 64 * 1024), parsed = asked.safeParse(read.ok ? read.body : null);
  if (!parsed.success) return no("Please check what you entered.", 400);
  const body = parsed.data, user = process.env.ADMIN_USERNAME ?? "";
  const isRight = attempt(limits.password, getClientKey(request), () => isAdminPassword(user, body.password));
  if (typeof isRight === "number") return no("Too many attempts. Please try again later.", 429);
  if (!isRight) return no("That password isn’t right.", 403);

  console.warn(`[SECURITY] Admin sign-in settings: ${body.action}`);
  switch (body.action) {
    case "app-start": {
      const secret = await startApp();
      if (!secret) return no("An authenticator app is set up already. Remove it first.", 409);
      const link = totpLink(secret, user);
      return ok({ secret, link, picture: `data:image/svg+xml;base64,${Buffer.from(renderSVG(link)).toString("base64")}` });
    }
    case "app-finish":
      return (await finishApp(body.code)) ? ok() : no("That code isn’t right. Try the next one the app shows.", 400);
    case "app-remove":
      return (await removeMethod(null)) ? ok() : no(LAST, 409);
    case "passkey-start":
      return ok({ options: await startAdding(user) });
    case "passkey-finish":
      return (await finishAdding(body.name, body.response)) ? ok() : no("The passkey wasn’t added. Please try again.", 400);
    case "passkey-remove":
      return (await removeMethod(body.id)) ? ok() : no(LAST, 409);
    case "on": {
      const recoveryCodes = await switchOn();
      if (!recoveryCodes) return no("Add a passkey or an authenticator app first.", 409);
      // Sessions from the password alone are over, but not the one that did this.
      await endAllSessions();
      await startSession();
      return ok({ recoveryCodes });
    }
    case "off":
      await switchOff();
      return ok();
    case "recovery-codes": {
      const recoveryCodes = await replaceRecoveryCodes();
      return recoveryCodes ? ok({ recoveryCodes }) : no("Two-step sign-in is off.", 409);
    }
    case "sign-out-everywhere":
      await endAllSessions();
      await startSession();
      return ok();
  }
}
