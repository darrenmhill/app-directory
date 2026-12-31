import type { Metadata } from "next";
import Link from "next/link";
import { appUrl, apps, length, priceText } from "@/lib/apps";
import { withTerms } from "@/lib/apps/terms";
import { basePath } from "@/lib/apps/base";

export const metadata: Metadata = { alternates: { canonical: `${appUrl(apps.inziteaudio)}/buy` }, title: { absolute: "Buy InziteAudio" }, description: "A licence for InziteAudio." };

export default async function BuyPage() {
  const app = await withTerms(apps.inziteaudio), price = priceText(app.pricePence), term = length(app.licenceDays);
  return (
    <main className="mx-auto max-w-3xl px-5 py-16">
      <h1 className="text-5xl font-bold tracking-tight">InziteAudio for {term}</h1>
      <p className="mt-5 text-lg leading-relaxed text-(--ia-soft)">
        One licence{price ? ` costs ${price} and` : ""} is for InziteAudio on {app.maxDevices === 1 ? "one Mac" : `up to ${app.maxDevices} Macs`}, for {term}. You can move it to another Mac whenever you like.
      </p>
      <p className="mt-8 rounded-xl bg-(--ia-panel) p-6 leading-relaxed ring-1 ring-(--ia-line)">
        Licences are not on sale yet. <Link href={`${await basePath(app)}/support`} className="text-(--ia-accent) underline underline-offset-4">Write to us</Link> and we will tell you when they are.
      </p>
      <h2 className="mt-14 text-2xl font-bold">Already have a key?</h2>
      <p className="mt-3 leading-relaxed text-(--ia-soft)">Open InziteAudio, choose Settings, and enter it under Licence. After you renew, the same key goes on working.</p>
    </main>
  );
}
