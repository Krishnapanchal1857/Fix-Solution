import type { NextRequest } from "next/server";
import { reviewActionSchema } from "@/domain/schemas";
import { requireStaff } from "@/server/auth";
import { handleRouteError, jsonOk, parseJsonBody } from "@/server/http";
import { decideReviewItem } from "@/server/review";

export const dynamic = "force-dynamic";

/** PATCH /api/review/items/[id] — records a reviewer opinion (not automatic training truth). */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const staff = await requireStaff(request, {
      rate: { scope: "review:decide", limit: 60, windowMs: 60_000 },
    });
    const { id } = await context.params;
    const input = await parseJsonBody(request, reviewActionSchema);
    const result = await decideReviewItem(staff.store, id, input, staff.actorRef);
    return jsonOk({
      item: result.item,
      notice:
        "Saved as a reviewer opinion. It is not merged into training data automatically; any future dataset change requires a separate consented and reviewed process.",
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
