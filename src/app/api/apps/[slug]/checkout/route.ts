import { startCheckout } from "@/lib/payments/checkout";
import { stripeApi } from "@/lib/payments/stripe";
import { SlidingLimit } from "@/lib/sliding-limit";

const limit = new SlidingLimit(10, 60 * 60_000);

/** Where the buy page's form goes. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return startCheckout(request, (await params).slug, stripeApi(), limit);
}
