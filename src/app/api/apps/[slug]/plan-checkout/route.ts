import { stripeApi } from "@/lib/payments/stripe";
import { startPlanCheckout } from "@/lib/plans/checkout";
import { SlidingLimit } from "@/lib/sliding-limit";

// 60 a minute for each app
const limit = new SlidingLimit(60, 60_000);

/** Where a plan app's server asks for Checkout. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return startPlanCheckout(request, (await params).slug, stripeApi(), limit);
}
