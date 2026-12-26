import type { NextRequest } from "next/server";
import { respondInputSchema } from "@/domain/schemas";
import { requireAuth } from "@/server/auth";
import { CaseService, isCaseRunning } from "@/server/cases";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { HttpError, handleRouteError, ndjsonStream, parseJsonBody } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/cases/[id]/respond — records the answer to the pending question
 * (clarification, location or label confirmation), then resumes the agent and
 * streams the run as NDJSON.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "case:respond", limit: 60, windowMs: 60_000 },
    });
    const { id } = await context.params;
    const input = await parseJsonBody(request, respondInputSchema);
    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    const record = await service.getCase(ctx.sid, id);
    if (isCaseRunning(id)) {
      throw new HttpError(409, "This case is already running. Wait for the current run to finish.", "case_busy");
    }
    if (!record.state.pendingQuestion) {
      throw new HttpError(409, "There is no pending question to answer for this case.", "no_pending_question");
    }
    if (record.state.status === "REFERRED_TO_EMERGENCY") {
      throw new HttpError(409, "Emergency guidance is active for this case.", "emergency_active");
    }
    const prep = await service.prepareRespond(ctx.sid, id, input.answer);
    return ndjsonStream((send) => service.streamRun(ctx.sid, id, send, prep.events));
  } catch (error) {
    return handleRouteError(error);
  }
}
