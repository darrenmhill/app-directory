import { askPlanState } from "@/lib/plans/read";
import { SlidingLimit } from "@/lib/sliding-limit";

// 60 a minute for each app
const limit = new SlidingLimit(60, 60_000);

/** Where a plan app's server reads an organisation's state, signed. */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return askPlanState(request, (await params).slug, limit);
}
