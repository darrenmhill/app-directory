import { stripeApi } from "@/lib/payments/stripe";
import { askPlanPortal } from "@/lib/plans/change";
import { planApiLimit } from "@/lib/plans/api-auth";

/** Where a plan app's server asks for a Customer Portal session. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return askPlanPortal(request, (await params).slug, stripeApi(), planApiLimit);
}
