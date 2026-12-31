"use server";

import { spendLink } from "@/lib/licensing/key-link";
import { notify } from "@/lib/licensing/notices";
import { mailer } from "@/lib/payments/key-email";

export type Shown = { key: string; purpose: "deliver" | "lost" } | { gone: true };

/** The key page's button: uses the link up and gives the key. */
export async function showKey(token: string): Promise<Shown> {
  // Anyone can call this with anything.
  const made = typeof token === "string" ? await spendLink(token) : null;
  if (!made) return { gone: true };
  const { key, licenceId, oldKeyEnd } = made;
  // Only a new key has an old one to tell of. `notify` never throws.
  if (oldKeyEnd === null) return { key, purpose: "deliver" };
  await notify(licenceId, "reissued", oldKeyEnd, mailer);
  return { key, purpose: "lost" };
}
