import type { NextRequest } from "next/server";
import { editDraftInputSchema } from "@/domain/schemas";
import { requireAuth } from "@/server/auth";
import { CaseService, checkRunnable, isCaseRunning } from "@/server/cases";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { HttpError, handleRouteError, ndjsonStream, parseJsonBody, type NdjsonSend } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/cases/[id]/draft — saves a user edit, re-runs claim verification
 * and invalidates any earlier approval or handoff. If the edited draft passes
 * verification the agent is resumed immediately (streamed as NDJSON) so it can
 * prepare a fresh approval request; otherwise the stream ends with a state
 * line and the blocking issues, with no run.
 */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "case:draft", limit: 60, windowMs: 60_000 },
    });
    const { id } = await context.params;
    const input = await parseJsonBody(request, editDraftInputSchema);
    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    await service.getCase(ctx.sid, id);
    if (isCaseRunning(id)) {
      throw new HttpError(409, "This case is already running. Wait for the current run to finish.", "case_busy");
    }
    const prep = await service.prepareDraftEdit(ctx.sid, id, input.body);
    return ndjsonStream(async (send: NdjsonSend) => {
      const runnable = checkRunnable(prep.state);
      if (!runnable.ok) {
        for (const event of prep.events) send({ type: "event", event });
        send({
          type: "state",
          state: prep.state,
          outcome: "paused",
          planner: "local",
          notRunReason: runnable.reason,
        });
        return;
      }
      await service.streamRun(ctx.sid, id, send, prep.events);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
