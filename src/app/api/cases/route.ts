import type { NextRequest } from "next/server";
import { createCaseInputSchema } from "@/domain/schemas";
import { requireAuth } from "@/server/auth";
import { CaseService } from "@/server/cases";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { handleRouteError, jsonOk, parseJsonBody } from "@/server/http";

export const dynamic = "force-dynamic";

/** GET /api/cases — cases owned by the current guest session, newest first. */
export async function GET(request: NextRequest) {
  try {
    const ctx = await requireAuth(request);
    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    const cases = await service.listCases(ctx.sid);
    return jsonOk({ cases });
  } catch (error) {
    return handleRouteError(error);
  }
}

/** POST /api/cases — creates a DRAFT case (no agent step runs yet). */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "case:create", limit: 30, windowMs: 60_000 },
    });
    const input = await parseJsonBody(request, createCaseInputSchema);
    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    const record = await service.createCase(ctx.sid, input);
    return jsonOk({ case: record }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
