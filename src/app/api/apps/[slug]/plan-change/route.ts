import { stripeApi } from "@/lib/payments/stripe";
import { askPlanChange } from "@/lib/plans/change";
import { SlidingLimit } from "@/lib/sliding-limit";

// 60 a minute for each app
const limit = new SlidingLimit(60, 60_000);

/** Where a plan app's server asks for another tier or interval. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return askPlanChange(request, (await params).slug, stripeApi(), limit);
}
