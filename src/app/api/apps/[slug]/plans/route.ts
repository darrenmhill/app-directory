import { publicPlans } from "@/lib/plans/read";
import { SlidingLimit } from "@/lib/sliding-limit";

// 60 a minute for each visitor
const limit = new SlidingLimit(60, 60_000);

/** A plan app's plans on sale, with prices before VAT. Public. */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return publicPlans(request, (await params).slug, limit);
}
