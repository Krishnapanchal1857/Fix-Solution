import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth";
import { CaseService } from "@/server/cases";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { handleRouteError, HttpError, jsonOk } from "@/server/http";
import { ALLOWED_UPLOAD_MIME, MAX_UPLOAD_BYTES } from "@/server/uploads";

export const dynamic = "force-dynamic";

const ROLES = ["photo", "label", "document"] as const;
type Role = (typeof ROLES)[number];

/** multipart framing overhead allowance on top of the file-size cap */
const FORM_OVERHEAD_BYTES = 512 * 1024;

/**
 * POST /api/cases/[id]/evidence — uploads one attachment (multipart form:
 * `file`, `role`, `consent=true`). Attachments are accepted only before the
 * investigation has started. Images are re-encoded to strip metadata.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "case:evidence", limit: 20, windowMs: 60_000 },
    });
    const { id } = await context.params;

    const declared = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES + FORM_OVERHEAD_BYTES) {
      throw new HttpError(413, "The file is larger than the 8 MB limit.", "file_too_large");
    }
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
      throw new HttpError(400, "Uploads must be sent as multipart/form-data.", "multipart_required");
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new HttpError(400, "The upload form could not be read.", "invalid_form");
    }
    const file = form.get("file");
    if (!file || typeof file === "string") {
      throw new HttpError(400, "Attach a file in the 'file' field.", "file_required");
    }
    const roleRaw = String(form.get("role") ?? "photo");
    if (!ROLES.includes(roleRaw as Role)) {
      throw new HttpError(400, "The attachment role must be photo, label or document.", "invalid_role");
    }
    const role = roleRaw as Role;
    const consent = form.get("consent") === "true";
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new HttpError(413, "The file is larger than the 8 MB limit.", "file_too_large");
    }
    if (file.type && !(ALLOWED_UPLOAD_MIME as readonly string[]).includes(file.type)) {
      // Advisory only: the real type is determined from magic bytes server-side.
      // A mismatched browser MIME still fails the magic-byte check in processUpload.
    }

    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await service.addEvidence(ctx.sid, id, {
      fileName: file.name || "attachment",
      role,
      consent,
      bytes,
    });
    return jsonOk({ case: { state: result.state, events: [] }, evidence: result.evidence }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
