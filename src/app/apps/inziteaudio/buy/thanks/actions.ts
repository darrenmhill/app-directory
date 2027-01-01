"use server";

import { cookies } from "next/headers";
import { BOUGHT_COOKIE } from "@/lib/payments/bought";
import { showKey, type Shown } from "../../key/[token]/actions";

/** The thank-you page's button: the key for what this browser bought. */
export async function showBoughtKey(): Promise<Shown> {
  return showKey((await cookies()).get(BOUGHT_COOKIE)?.value ?? "");
}
