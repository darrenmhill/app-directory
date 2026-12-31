import { receive } from "@/lib/payments/receive";
import { stripeApi } from "@/lib/payments/stripe";
import { handleEvent } from "@/lib/payments/webhook";

/** Where Stripe sends its events. */
export async function POST(request: Request) {
  return receive(request, stripeApi(), handleEvent);
}
