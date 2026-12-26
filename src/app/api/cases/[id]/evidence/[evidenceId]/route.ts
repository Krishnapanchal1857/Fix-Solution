import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth";
import { CaseService } from "@/server/cases";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { handleRouteError } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/cases/[id]/evidence/[evidenceId] — serves the stored file only to
 * the session that owns the case. Another session gets 404 (not 403) so the
 * existence of evidence is not disclosed.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string; evidenceId: string }> }) {
  try {
    const ctx = await requireAuth(request);
    const { id, evidenceId } = await context.params;
    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    const { bytes, item } = await service.getEvidenceFile(ctx.sid, id, evidenceId);
    const body = Buffer.from(bytes);
    return new Response(new Uint8Array(body), {
      status: 200,
      headers: {
        "Content-Type": item.mimeType,
        "Content-Length": String(body.byteLength),
        "Content-Disposition": `inline; filename="${item.fileName.replace(/["\\\r\n]/g, "_")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
