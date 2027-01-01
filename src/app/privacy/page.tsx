/* eslint-disable react/jsx-key -- the sections never change places */
import type { Metadata } from "next";
import Link from "next/link";
import { SiteLegalPage } from "@/components/legal-page";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = {
  title: "General privacy policy",
  description: "What Inzite’s website and apps know about you, and who else sees it.",
  alternates: { canonical: "/privacy" },
};

export default function GeneralPrivacyPage() {
  return (
    <SiteLegalPage
      title="General privacy policy"
      intro={`This policy covers this website and every app we sell here. ${COMPANY}, is responsible for this information. Each app’s own privacy policy adds to this one and wins where they differ.`}
      sections={[
        ["Payments", <><p>Stripe is our payment processor. Your card details go to Stripe and never reach this site. Stripe Tax works out any VAT for your country.</p><p>Stripe’s own <a href="https://stripe.com/privacy">privacy policy</a> says what Stripe does with your information.</p></>],
        ["Messages and emails", <p>If you write to us, we keep what you put in the form and use it to answer you. It also reaches us by email. The form uses Cloudflare Turnstile to keep out automated messages, and it checks details of your browser.</p>],
        ["The website", <p>Our hosting and security providers record technical details of each visit, such as your IP address, browser and the pages asked for. We use no advertising or analytics cookies on these pages.</p>],
        ["Why we may use it", <p>To answer you, prevent misuse and keep the service safe (our legitimate interests), and to meet legal duties, such as keeping accounts.</p>],
        ["Who else sees it", <p>Only the companies that run our service for us: Stripe for payments, Railway for hosting, Cloudflare for security, and our email provider. Some work outside the UK, and where they do we rely on safeguards that UK law recognises. We never sell your information.</p>],
        ["How long we keep it", <p>Messages for as long as we need them to help you. Each app’s own privacy policy says how long we keep the rest.</p>],
        ["Your rights", <p>You can ask to see your information, correct it, delete it, limit or object to its use, or have a copy to take elsewhere. <Link href="/contact">Write to us</Link> and we will answer within a month. If you aren’t happy with our answer, you can complain to the Information Commissioner’s Office at <a href="https://ico.org.uk/make-a-complaint/">ico.org.uk</a>.</p>],
        ["Changes", <p>If we change this policy, the new one will be here with its date.</p>],
      ]}
    />
  );
}
