import { askPlanState } from "@/lib/plans/read";
import { planApiLimit } from "@/lib/plans/api-auth";

/** Where a plan app's server reads an organisation's state, signed. */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return askPlanState(request, (await params).slug, planApiLimit);
}
