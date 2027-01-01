import { appUrl, licenceApps } from "@/lib/apps";
import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import { jsonForScript } from "@/lib/json-script";
import { inOrder } from "@/lib/project-order";
import { prisma } from "@/lib/prisma";
import { syncIfStale } from "@/lib/github-sync";
import { siteDescription, siteTitle, siteUrl } from "@/lib/site";
import ProjectCard from "@/components/project-card";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

const projectSelect = {
  id: true,
  githubName: true,
  displayName: true,
  githubUrl: true,
  shortDesc: true,
  longDesc: true,
  productionUrl: true,
  isPrivate: true,
  language: true,
  stars: true,
  displayOrder: true,
  screenshotMime: true,
  updatedAt: true,
} as const;

export default async function HomePage() {
  let projects = await prisma.project.findMany({
    where: { isExcluded: false },
    select: projectSelect,
  });

  if (projects.length === 0) {
    // First run with an empty database: sync before rendering so the page isn't blank
    try {
      await syncIfStale();
      projects = await prisma.project.findMany({
        where: { isExcluded: false },
            select: projectSelect,
      });
    } catch {
      // Continue with existing data
    }
  } else {
    // Refresh GitHub data in the background after the response is sent
    after(() => syncIfStale().catch(() => {}));
  }

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        name: siteTitle,
        description: siteDescription,
        ...(siteUrl ? { url: siteUrl } : {}),
      },
      {
        "@type": "ItemList",
        name: siteTitle,
        numberOfItems: projects.length,
        itemListElement: inOrder(projects).map((project, index) => ({
          "@type": "ListItem",
          position: index + 1,
          item: {
            "@type": "SoftwareSourceCode",
            name: project.displayName || project.githubName,
            ...(project.shortDesc || project.longDesc
              ? { description: project.shortDesc || project.longDesc }
              : {}),
            ...(project.isPrivate ? {} : { codeRepository: project.githubUrl }),
            ...(project.language
              ? { programmingLanguage: project.language }
              : {}),
            ...(project.productionUrl || !project.isPrivate
              ? { url: project.productionUrl || project.githubUrl }
              : {}),
            ...(project.screenshotMime && siteUrl
              ? {
                  image: `${siteUrl}/api/screenshots/${project.id}?v=${project.updatedAt.getTime()}`,
                }
              : {}),
          },
        })),
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonForScript(jsonLd) }}
      />
      <header className="bg-primary text-white">
        <div className="max-w-7xl mx-auto px-6 py-8 flex flex-wrap items-center gap-5">
          <a href="https://inzite.com" target="_blank" rel="noopener noreferrer">
            <img
              src="/logo-white.svg"
              alt="Inzite"
              className="h-10"
              width="118"
              height="40"
            />
          </a>
          <div>
            <h1 className="text-2xl font-bold">{siteTitle}</h1>
            <p className="mt-1 text-accent text-sm">
              A collection of projects and applications
            </p>
          </div>
          <Link
            href="/contact"
            className="sm:ml-auto px-5 py-2.5 bg-accent text-primary font-medium rounded-lg hover:bg-accent-hover transition-colors"
          >
            Get in touch
          </Link>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-8">
        <section aria-labelledby="apps" className="mb-10">
          <h2 id="apps" className="text-lg font-bold mb-3">Apps</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {licenceApps().map((app) => (
              <Link key={app.slug} href={app.host ? appUrl(app) : app.path} className="flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm hover:border-accent/30 hover:shadow-lg transition-all">
                <img src={`/apps/${app.slug}/screenshot.jpg`} alt={`${app.name} on a Mac`} className="aspect-video w-full object-cover object-top" width="1000" height="560" />
                <span className="flex items-center gap-4 p-5">
                  <img src={`/apps/${app.slug}/icon.svg`} alt="" className="h-14 w-14" width="56" height="56" />
                  <span>
                    <span className="block font-bold">{app.name}</span>
                    <span className="block text-sm text-secondary">{app.tagline}</span>
                  </span>
                </span>
              </Link>
            ))}
          </div>
        </section>
        {projects.length === 0 ? (
          <p className="text-muted text-center py-12">
            No projects yet. Sync from GitHub via the admin panel.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {inOrder(projects).map((project, index) => (
              <ProjectCard
                key={project.id}
                id={project.id}
                githubName={project.githubName}
                displayName={project.displayName}
                githubUrl={project.githubUrl}
                shortDesc={project.shortDesc}
                longDesc={project.longDesc}
                productionUrl={project.productionUrl}
                isPrivate={project.isPrivate}
                stars={project.stars}
                hasScreenshot={!!project.screenshotMime}
                screenshotVersion={project.updatedAt.getTime()}
                priority={index < 3}
              />
            ))}
          </div>
        )}
      </main>

      <footer className="mt-auto bg-primary text-white/60">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-center gap-6 text-sm">
          <a
            href="https://inzite.com"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-accent transition-colors"
          >
            inzite.com
          </a>
          <Link href="/terms" className="hover:text-accent transition-colors">Terms</Link>
          <Link href="/privacy" className="hover:text-accent transition-colors">Privacy</Link>
        </div>
      </footer>
    </>
  );
}
