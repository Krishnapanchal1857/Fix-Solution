import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth";
import { createEvidenceLinkToken } from "@/server/evidence-links";
import { CaseService } from "@/server/cases";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { handleRouteError, HttpError, jsonOk } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/cases/[id]/evidence/[evidenceId]/link — issues a signed, expiring
 * (5 minutes) URL for one stored evidence file. Only the owner can mint it;
 * another session gets 404 so the evidence existence is not disclosed.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string; evidenceId: string }> }) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "evidence:link", limit: 60, windowMs: 60_000 },
    });
    const { id, evidenceId } = await context.params;
    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    const record = await service.getCase(ctx.sid, id);
    const item = record.state.evidence.find((e) => e.id === evidenceId);
    if (!item) throw new HttpError(404, "Evidence file not found.", "evidence_not_found");
    const { token, expiresAt } = createEvidenceLinkToken(
      { caseId: id, evidenceId, ownerId: ctx.sid },
      ctx.config.sessionSecret,
    );
    return jsonOk({
      url: `/api/cases/${encodeURIComponent(id)}/evidence/${encodeURIComponent(evidenceId)}?token=${encodeURIComponent(token)}`,
      expiresAt,
      ttlSeconds: 300,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
