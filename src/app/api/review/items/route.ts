import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth";
import { handleRouteError, jsonOk } from "@/server/http";
import { assertReviewer, listReview } from "@/server/review";

export const dynamic = "force-dynamic";

/** GET /api/review/items — reviewer-token gated list of uncertain model outputs. */
export async function GET(request: NextRequest) {
  try {
    const ctx = await requireAuth(request);
    assertReviewer(request, ctx.config);
    const result = await listReview(ctx.store);
    return jsonOk(result);
  } catch (error) {
    return handleRouteError(error);
  }
}
