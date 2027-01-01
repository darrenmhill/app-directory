/* eslint-disable react/jsx-key -- the sections never change places */
import type { Metadata } from "next";
import Link from "next/link";
import { SiteLegalPage } from "@/components/legal-page";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = {
  title: "General terms",
  description: "Inzite’s terms for this website and every app sold here.",
  alternates: { canonical: "/terms" },
};

export default function GeneralTermsPage() {
  return (
    <SiteLegalPage
      title="General terms"
      intro={`These terms are between you and ${COMPANY}. They apply to this website and to every app we sell here. Each app’s own terms add to these and win where they differ.`}
      sections={[
        ["If something goes wrong", <><p>Nothing here takes away rights the law gives you as a consumer, or limits our responsibility for death or injury caused by our negligence, for fraud, or for anything else the law doesn’t let us limit.</p><p>Beyond that, we aren’t responsible for losses neither of us could have expected, or for business losses such as lost profit or data.</p></>],
        ["Changes and law", <p>If we change these terms or an app’s own, we will put the new ones in the same place. The law of England and Wales applies. If you are a consumer who lives elsewhere, you keep the protection of the law there and can go to your local courts.</p>],
        ["Questions", <p><Link href="/contact">Write to us</Link>. How we handle your information is in our <Link href="/privacy">privacy policy</Link>.</p>],
      ]}
    />
  );
}
