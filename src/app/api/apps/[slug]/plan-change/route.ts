import { stripeApi } from "@/lib/payments/stripe";
import { askPlanChange } from "@/lib/plans/change";
import { planApiLimit } from "@/lib/plans/api-auth";

/** Where a plan app's server asks for another tier or interval. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return askPlanChange(request, (await params).slug, stripeApi(), planApiLimit);
}
