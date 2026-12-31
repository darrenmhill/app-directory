import { termsDateText } from "@/lib/apps/legal";

/** A plain page of headed paragraphs. */
export function LegalPage({ title, intro, sections, children }: { title: string; intro: React.ReactNode; sections: [string, React.ReactNode][]; children?: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl px-5 py-16">
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">{title}</h1>
      <p className="mt-3 text-sm text-(--ia-faint)">Last changed on {termsDateText}</p>
      <p className="mt-6 text-lg leading-relaxed text-(--ia-soft)">{intro}</p>
      {sections.map(([heading, text]) => (
        <section key={heading}>
          <h2 className="mt-9 text-xl font-bold">{heading}</h2>
          <div className="mt-2 space-y-3 leading-relaxed text-(--ia-soft) [&_a]:text-(--ia-accent) [&_a]:underline [&_a]:underline-offset-4 [&_li]:mt-1.5 [&_ul]:list-disc [&_ul]:pl-5">{text}</div>
        </section>
      ))}
      {children}
    </main>
  );
}

export const COMPANY = "Inzite Ltd, a company registered in England and Wales (number 09266996), at Lynton House, 7-12 Tavistock Square, London, WC1H 9BQ";
