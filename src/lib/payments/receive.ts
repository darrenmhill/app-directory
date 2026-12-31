// Takes Stripe's webhook calls. A 500 makes Stripe send the event again.
import type Stripe from "stripe";
import { readCapped } from "../read-json";
import { mailKey } from "./key-email";
import type { StripeApi } from "./stripe";
import type { handleEvent } from "./webhook";

const MAX_BODY_BYTES = 1024 * 1024;

const refuse = (status: number, error: string) => Response.json({ error }, { status });

export async function receive(request: Request, api: StripeApi | null, handle: typeof handleEvent): Promise<Response> {
  if (!api) return refuse(503, "Payments are not set up");
  const signature = request.headers.get("stripe-signature");
  if (!signature) return refuse(400, "Missing signature");
  // The signature covers the body exactly as sent, so it is read without parsing
  const raw = await readCapped(request, MAX_BODY_BYTES);
  if (!raw) return refuse(413, "Too large");

  let event: Stripe.Event;
  try {
    event = api.event(raw.toString("utf8"), signature);
  } catch {
    return refuse(400, "Invalid signature");
  }

  try {
    await handle(event, api, mailKey);
  } catch (err) {
    console.error(`[Stripe] ${event.type} ${event.id} failed:`, err instanceof Error ? err.message : err);
    return refuse(500, "Not processed");
  }
  return Response.json({ received: true });
}
