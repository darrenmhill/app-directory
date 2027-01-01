/** When the words of the general or the plan apps' terms or privacy policy last changed. */
const CHANGED = new Date("2027-01-01").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** A plain page of headed paragraphs, in the site's own colours. */
export function SiteLegalPage({ title, intro, sections }: { title: string; intro: React.ReactNode; sections: [string, React.ReactNode][] }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-16">
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">{title}</h1>
      <p className="mt-3 text-sm text-secondary">Last changed on {CHANGED}</p>
      <p className="mt-6 text-lg leading-relaxed text-secondary [&_a]:text-accent-dark [&_a]:underline [&_a]:underline-offset-4">{intro}</p>
      {sections.map(([heading, text]) => (
        <section key={heading}>
          <h2 className="mt-9 text-xl font-bold">{heading}</h2>
          <div className="mt-2 space-y-3 leading-relaxed text-secondary [&_a]:text-accent-dark [&_a]:underline [&_a]:underline-offset-4 [&_li]:mt-1.5 [&_ul]:list-disc [&_ul]:pl-5">{text}</div>
        </section>
      ))}
    </main>
  );
}
