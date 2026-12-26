import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth";
import { CaseService } from "@/server/cases";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { handleRouteError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/cases/[id] — full case state and event log (owner only; others get 404). */
export async function GET(request: NextRequest, context: Ctx) {
  try {
    const ctx = await requireAuth(request);
    const { id } = await context.params;
    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    const record = await service.getCase(ctx.sid, id);
    return jsonOk({ case: record });
  } catch (error) {
    return handleRouteError(error);
  }
}

/** DELETE /api/cases/[id] — deletes state, events and stored evidence files immediately. */
export async function DELETE(request: NextRequest, context: Ctx) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "case:delete", limit: 30, windowMs: 60_000 },
    });
    const { id } = await context.params;
    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    await service.deleteCase(ctx.sid, id);
    return jsonOk({ ok: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
