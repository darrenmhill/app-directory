import type { Metadata } from "next";
import Link from "next/link";
import ContactForm from "@/components/contact-form";
import { MAX_MESSAGE_LENGTH } from "@/lib/contact";
import { siteTitle } from "@/lib/site";

// Reads the Turnstile key when the page is requested, not when it is built
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Contact",
  description: `Get in touch about any of the apps on ${siteTitle}.`,
  alternates: { canonical: "/contact" },
};

export default function ContactPage() {
  return (
    <>
      <header className="bg-primary text-white">
        <div className="max-w-2xl mx-auto px-6 py-8">
          <Link href="/" className="text-sm text-accent hover:text-accent-hover transition-colors">
            &larr; All apps
          </Link>
          <h1 className="mt-2 text-2xl font-bold">Get in touch</h1>
        </div>
      </header>
      <main className="w-full max-w-2xl mx-auto px-6 py-8">
        <p className="mb-6 text-secondary">
          Have a question about one of the apps, or a project in mind? Send a message.
        </p>
        <ContactForm
          maxLength={MAX_MESSAGE_LENGTH}
          turnstileSiteKey={process.env.TURNSTILE_SITE_KEY}
        />
      </main>
    </>
  );
}
