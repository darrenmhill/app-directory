import { stripeApi } from "@/lib/payments/stripe";
import { askPlanSeats } from "@/lib/plans/change";
import { planApiLimit } from "@/lib/plans/api-auth";

/** Where a plan app's server asks for more or fewer extra seats. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return askPlanSeats(request, (await params).slug, stripeApi(), planApiLimit);
}
