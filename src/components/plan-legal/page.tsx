import type { Metadata } from "next";
import { planLegal } from "@/lib/plans/legal";

export async function planLegalMetadata(slug: string, page: "terms" | "privacy"): Promise<Metadata> {
  const app = (await planLegal(slug))?.app;
  if (!app) return {};
  const [title, description] = page === "terms"
    ? [`${app.name} terms`, `The terms for using ${app.name}.`]
    : [`${app.name} privacy policy`, `What ${app.name} and this site keep about you when you subscribe.`];
  return { title, description, alternates: { canonical: `${app.path}/${page}` } };
}
