import type { NextRequest } from "next/server";
import { approvalInputSchema } from "@/domain/schemas";
import { requireAuth } from "@/server/auth";
import { CaseService, isCaseRunning } from "@/server/cases";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { HttpError, handleRouteError, ndjsonStream, parseJsonBody } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/cases/[id]/approval — records an explicit approve/reject decision
 * for the pending handoff. Approval never submits anything: on approval the
 * agent only prepares the official-channel link and copy-ready draft; on
 * rejection the run finishes with the draft kept and no handoff.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "case:approval", limit: 60, windowMs: 60_000 },
    });
    const { id } = await context.params;
    const input = await parseJsonBody(request, approvalInputSchema);
    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    const record = await service.getCase(ctx.sid, id);
    if (isCaseRunning(id)) {
      throw new HttpError(409, "This case is already running. Wait for the current run to finish.", "case_busy");
    }
    if (!record.state.pendingApproval) {
      throw new HttpError(409, "There is no approval request waiting for a decision.", "no_pending_approval");
    }
    const prep = await service.prepareApproval(ctx.sid, id, input);
    return ndjsonStream((send) => service.streamRun(ctx.sid, id, send, prep.events));
  } catch (error) {
    return handleRouteError(error);
  }
}
