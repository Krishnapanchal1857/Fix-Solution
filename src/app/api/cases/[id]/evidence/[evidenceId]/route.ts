import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth";
import { CaseService } from "@/server/cases";
import { getConfig } from "@/server/config";
import { getStore } from "@/server/db";
import { verifyEvidenceLinkToken } from "@/server/evidence-links";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { handleRouteError, HttpError } from "@/server/http";
import { checkIpRate } from "@/server/auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/cases/[id]/evidence/[evidenceId] — serves the stored file to the
 * owning session, or to the holder of an unexpired HMAC-signed link token
 * minted by the owner. Another session gets 404 (not 403) so the existence of
 * evidence is not disclosed.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string; evidenceId: string }> }) {
  try {
    const { id, evidenceId } = await context.params;
    const token = new URL(request.url).searchParams.get("token");
    let service: CaseService;
    let ownerId: string;

    if (token) {
      checkIpRate(request, "evidence:token", 120, 60_000);
      const config = getConfig();
      const verifiedOwner = verifyEvidenceLinkToken(token, { caseId: id, evidenceId }, config.sessionSecret);
      if (!verifiedOwner) {
        throw new HttpError(403, "This evidence link is invalid or has expired. Reopen the case to request a new one.", "link_expired");
      }
      const store = await getStore(config);
      service = new CaseService(config, store, getEvidenceStorage(config));
      ownerId = verifiedOwner;
    } else {
      const ctx = await requireAuth(request);
      service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
      ownerId = ctx.sid;
    }

    const { bytes, item } = await service.getEvidenceFile(ownerId, id, evidenceId);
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
