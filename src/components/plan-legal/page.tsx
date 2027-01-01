import type { Metadata } from "next";
import { findPlanApp } from "@/lib/apps";

export function planLegalMetadata(slug: string, page: "terms" | "privacy"): Metadata {
  const app = findPlanApp(slug);
  if (!app) return {};
  const [title, description] = page === "terms"
    ? [`${app.name} terms`, `The terms for using ${app.name}.`]
    : [`${app.name} privacy policy`, `What ${app.name} and this site keep about you when you subscribe.`];
  return { title, description, alternates: { canonical: `${app.path}/${page}` } };
}
