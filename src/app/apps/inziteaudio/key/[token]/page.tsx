import type { Metadata } from "next";
import { apps } from "@/lib/apps";
import { basePath } from "@/lib/apps/base";
import { viewLink } from "@/lib/licensing/key-link";
import { showKey } from "./actions";
import { Gone, ShowKey } from "./show-key";

export const dynamic = "force-dynamic";

// The address is a secret, so kept out of search results. src/middleware.ts keeps it out of caches and referrers.
export const metadata: Metadata = { title: { absolute: "Your InziteAudio key" }, robots: { index: false, follow: false } };

/** Where the links in emails lead. Looking changes nothing, as mail scanners open links: the button does. */
export default async function KeyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await viewLink(token);
  const lostKey = `${await basePath(apps.inziteaudio)}/support#lost-key`;
  return (
    <main className="mx-auto max-w-3xl px-5 py-16">
      {link.state === "gone" ? (
        <Gone lostKey={lostKey} />
      ) : (
        <ShowKey show={showKey.bind(null, token)} purpose={link.purpose} appName={link.appName} keyEnd={link.keyEnd} lostKey={lostKey} />
      )}
    </main>
  );
}
