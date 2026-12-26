import type { NextRequest } from "next/server";
import { statusActionInputSchema } from "@/domain/schemas";
import { requireAuth } from "@/server/auth";
import { CaseService, checkRunnable } from "@/server/cases";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { handleRouteError, jsonOk, parseJsonBody } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/cases/[id]/status — case-level actions outside the agent run:
 * user_reported_submitted, user_reported_resolved, schedule_follow_up,
 * complete_follow_up, reopen, close.
 *
 * These only change the user's own tracking fields. Nothing here contacts an
 * authority; "submitted" and "resolved" are always user-reported.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "case:status", limit: 60, windowMs: 60_000 },
    });
    const { id } = await context.params;
    const input = await parseJsonBody(request, statusActionInputSchema);
    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    const prep = await service.applyStatus(ctx.sid, id, input);
    const runnable = checkRunnable(prep.state);
    return jsonOk({
      case: prep,
      runnable: runnable.ok,
      ...(runnable.ok ? {} : { notRunnableReason: runnable.reason }),
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
