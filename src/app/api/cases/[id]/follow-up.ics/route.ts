import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth";
import { CaseService } from "@/server/cases";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { handleRouteError } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/cases/[id]/follow-up.ics — downloads the scheduled personal
 * follow-up reminder as an iCalendar file. It is a user-side reminder, not a
 * legal deadline, and contains no description, location or phone number.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireAuth(request);
    const { id } = await context.params;
    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    const { ics, fileName } = await service.followUpIcs(ctx.sid, id);
    return new Response(ics, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
