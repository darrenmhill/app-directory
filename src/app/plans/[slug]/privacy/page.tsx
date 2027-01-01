import { notFound } from "next/navigation";
import { planLegalMetadata } from "@/components/plan-legal/page";
import { PlanPrivacy } from "@/components/plan-legal/privacy";
import { planLegal } from "@/lib/plans/legal";

// Whether it is there depends on what is on sale now
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props) {
  return planLegalMetadata((await params).slug, "privacy");
}

export default async function PlanPrivacyPage({ params }: Props) {
  const found = await planLegal((await params).slug);
  if (!found) notFound();
  return <PlanPrivacy app={found.app} />;
}
