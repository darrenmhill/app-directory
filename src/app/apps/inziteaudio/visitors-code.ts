import { headers } from "next/headers";
import type { AppInfo } from "@/lib/apps";
import { addressKey } from "@/lib/client-ip";
import { isSellable } from "@/lib/payments/checkout";
import { tryCode, type Code } from "@/lib/payments/codes";
import { stripeApi } from "@/lib/payments/stripe";

/** What the code in the address does, if it is one and the app is on sale. */
export async function visitorsCode(typed: string | string[] | undefined, app: AppInfo): Promise<Code | null> {
  if (typeof typed !== "string" || !typed || typed.length > 40 || stripeApi() === null || !isSellable(app)) return null;
  const code = await tryCode(typed, app, addressKey((await headers()).get("x-real-ip") ?? ""));
  return code === "busy" ? null : code;
}
