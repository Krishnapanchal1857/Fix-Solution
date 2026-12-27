import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth";
import { handleRouteError } from "@/server/http";
import { publicUser } from "@/server/session";

export const dynamic = "force-dynamic";

/**
 * GET /api/account/export â€” downloads everything FixSolution holds for the
 * signed-in principal as JSON: profile, preferences, consent history, login
 * history and every owned investigation (state + event log + evidence metadata).
 * Raw evidence bytes are not embedded; each file stays downloadable per item.
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "account:export", limit: 5, windowMs: 60_000 },
    });
    const summaries = await ctx.store.listCases(ctx.sid);
    const cases = [];
    for (const summary of summaries) {
      const record = await ctx.store.getCase(ctx.sid, summary.id).catch(() => null);
      if (record) cases.push(record);
    }
    const [preferences, consents, loginHistory] = await Promise.all([
      ctx.store.getPreferences(ctx.sid),
      ctx.store.listConsentHistory(ctx.sid),
      ctx.store.listLoginHistory(ctx.sid),
    ]);
    await ctx.store.recordAudit({
      actorRef: ctx.sid,
      action: "account.exported",
      targetType: "user",
      targetRef: ctx.sid,
      metadata: { cases: cases.length },
    });
    const payload = {
      format: "fixsolution.account-export.v2",
      exportedAt: new Date().toISOString(),
      notice:
        "This export contains your own investigations, evidence metadata, preferences and consent history. It excludes secrets, session tokens and stored file bytes. AI findings remain labelled as inferred or needing confirmation, not as verified facts.",
      account: { id: ctx.sid, kind: ctx.kind, ...publicUser(ctx.user) },
      preferences,
      consents,
      loginHistory,
      cases,
    };
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="fixsolution-export-${stamp}.json"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
