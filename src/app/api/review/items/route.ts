import type { NextRequest } from "next/server";
import { requireStaff } from "@/server/auth";
import { handleRouteError, jsonOk } from "@/server/http";
import { listReview } from "@/server/review";

export const dynamic = "force-dynamic";

/** GET /api/review/items — RBAC-gated list of uncertain model outputs (reviewer/admin role or operator token). */
export async function GET(request: NextRequest) {
  try {
    const staff = await requireStaff(request);
    const result = await listReview(staff.store);
    return jsonOk({ ...result, reviewer: { actorRef: staff.actorRef, role: staff.role } });
  } catch (error) {
    return handleRouteError(error);
  }
}
