import type { Metadata } from "next";
import Link from "next/link";
import { apps } from "@/lib/apps";
import { basePath } from "@/lib/apps/base";

const app = apps.inziteaudio;
export const metadata: Metadata = { alternates: { canonical: "/buy" }, title: { absolute: "Buy InziteAudio" }, description: "A yearly licence for InziteAudio." };

export default async function BuyPage() {
  return (
    <main className="mx-auto max-w-3xl px-5 py-16">
      <h1 className="text-5xl font-bold tracking-tight">A year of InziteAudio</h1>
      <p className="mt-5 text-lg leading-relaxed text-(--ia-soft)">
        One licence{app.price ? ` costs ${app.price} and` : ""} is for InziteAudio on up to {app.maxDevices} Macs, for one year. You can move it to another Mac whenever you like.
      </p>
      <p className="mt-8 rounded-xl bg-(--ia-panel) p-6 leading-relaxed ring-1 ring-(--ia-line)">
        Licences are not on sale yet. <Link href={`${await basePath(app)}/support`} className="text-(--ia-accent) underline underline-offset-4">Write to us</Link> and we will tell you when they are.
      </p>
      <h2 className="mt-14 text-2xl font-bold">Already have a key?</h2>
      <p className="mt-3 leading-relaxed text-(--ia-soft)">Open InziteAudio, choose Settings, and enter it under Licence. After you renew, the same key goes on working.</p>
    </main>
  );
}
