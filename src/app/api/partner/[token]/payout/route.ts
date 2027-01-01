import { startPayoutSetup } from "@/lib/payments/payout-setup";
import { stripeApi } from "@/lib/payments/stripe";
import { SlidingLimit } from "@/lib/sliding-limit";

const limit = new SlidingLimit(10, 60 * 60_000);

/** Where the payout form on a partner's page goes. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  return startPayoutSetup(request, (await params).token, stripeApi(), limit);
}
