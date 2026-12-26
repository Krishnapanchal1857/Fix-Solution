import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth";
import { CaseService, checkRunnable, isCaseRunning } from "@/server/cases";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { HttpError, handleRouteError, ndjsonStream } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/cases/[id]/run — runs the agent and streams NDJSON lines:
 * `{"type":"event","event":...}` for each trace event and a final
 * `{"type":"state","state":...,"outcome":...,"planner":...}`.
 * Validation, auth and runnability errors are returned as JSON (not a stream).
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "case:run", limit: 60, windowMs: 60_000 },
    });
    const { id } = await context.params;
    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    const record = await service.getCase(ctx.sid, id);
    if (isCaseRunning(id)) {
      throw new HttpError(409, "This case is already running. Wait for the current run to finish.", "case_busy");
    }
    const runnable = checkRunnable(record.state);
    if (!runnable.ok) {
      throw new HttpError(409, runnable.reason, "not_runnable");
    }
    return ndjsonStream((send) => service.streamRun(ctx.sid, id, send));
  } catch (error) {
    return handleRouteError(error);
  }
}
