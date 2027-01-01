// What the browser holds between two steps of signing in: signed, for one purpose, and short-lived.
import { createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { getSecret } from "../auth";
import { safeCompare } from "../session-token";

type Purpose = "code" | "passkey-in" | "passkey-add";
const NAME = "admin_step", AGE_MS = 5 * 60_000;
const store = globalThis as unknown as { usedTickets?: Map<string, number> };
const used = (store.usedTickets ??= new Map());

const sign = (purpose: Purpose, body: string) => createHmac("sha256", getSecret()).update(`admin-step.${purpose}.${body}`).digest("hex");

export async function giveTicket(purpose: Purpose, value: string) {
  const body = `${Date.now() + AGE_MS}.${value}`;
  (await cookies()).set(NAME, `${body}.${sign(purpose, body)}`, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", maxAge: AGE_MS / 1000, path: "/api/admin" });
}

/** The value of a good ticket, or null. */
export async function readTicket(purpose: Purpose): Promise<string | null> {
  const [expiry, value, signature, ...rest] = (await cookies()).get(NAME)?.value?.split(".") ?? [];
  if (!signature || rest.length || !safeCompare(signature, sign(purpose, `${expiry}.${value}`))) return null;
  return Number(expiry) > Date.now() && !used.has(value) ? value : null;
}

/** The same, and it never works again. */
export async function takeTicket(purpose: Purpose): Promise<string | null> {
  const value = await readTicket(purpose);
  // Looked at again with nothing awaited in between, so that only one of two at once has it.
  if (value === null || used.has(value)) return null;
  for (const [old, until] of used) if (until < Date.now()) used.delete(old);
  used.set(value, Date.now() + AGE_MS);
  (await cookies()).set(NAME, "", { maxAge: 0, path: "/api/admin" });
  return value;
}
