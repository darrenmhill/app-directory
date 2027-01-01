import { stripeApi } from "@/lib/payments/stripe";
import { startPlanCheckout } from "@/lib/plans/checkout";
import { planApiLimit } from "@/lib/plans/api-auth";

/** Where a plan app's server asks for Checkout. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return startPlanCheckout(request, (await params).slug, stripeApi(), planApiLimit);
}
