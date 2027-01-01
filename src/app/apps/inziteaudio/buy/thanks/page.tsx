import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { apps } from "@/lib/apps";
import { basePath } from "@/lib/apps/base";
import { viewPurchase } from "@/lib/licensing/key-link";
import { BOUGHT_COOKIE, isToken } from "@/lib/payments/bought";
import { ShowKey } from "../../key/[token]/show-key";
import { pageMetadata } from "../../metadata";
import { showBoughtKey } from "./actions";
import { Wait } from "./wait";

// Only for someone who has just paid, so kept out of search results.
export const metadata: Metadata = {
  ...pageMetadata({ title: "Thank you for buying InziteAudio", description: "Get your InziteAudio key.", path: "/buy/thanks" }),
  robots: { index: false },
};

/** Shows the key to the browser that bought it, so that nobody has to wait for an email. */
export default async function ThanksPage() {
  const token = (await cookies()).get(BOUGHT_COOKIE)?.value;
  const bought = isToken(token) ? await viewPurchase(token) : null;
  const support = `${await basePath(apps.inziteaudio)}/support`, link = "text-(--ia-accent) underline underline-offset-4";
  const help = (
    <p className="mt-5 text-lg leading-relaxed text-(--ia-soft)">
      We also email you a link to your key. If it doesn’t arrive, look in your spam folder, then <Link href={support} className={link}>contact support</Link>.
    </p>
  );
  return (
    <main className="mx-auto max-w-3xl px-5 py-16">
      <h1 className="mb-10 text-5xl font-bold tracking-tight">Thank you for buying InziteAudio.</h1>
      {bought?.state === "ready" ? (
        <>
          <ShowKey show={showBoughtKey} purpose="deliver" appName={bought.appName} keyEnd={bought.keyEnd} lostKey={`${support}#lost-key`} isPart />
          <p className="mt-8 leading-relaxed text-(--ia-soft)">In InziteAudio, choose Settings and enter the key under Licence. We also email you a link to it.</p>
        </>
      ) : bought?.state === "waiting" ? (
        <Wait>{help}</Wait>
      ) : bought ? (
        <p className="text-lg leading-relaxed text-(--ia-soft)">
          Your key has been shown here, or this page is too old to show it. <Link href={`${support}#lost-key`} className={link}>Ask for a new key</Link> if you need one.
        </p>
      ) : (
        help
      )}
    </main>
  );
}
