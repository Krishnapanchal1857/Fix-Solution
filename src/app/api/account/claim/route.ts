import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth";
import { HttpError, handleRouteError, jsonOk } from "@/server/http";
import { readSessionId, SESSION_COOKIE } from "@/server/session";

export const dynamic = "force-dynamic";

/**
 * POST /api/account/claim — moves investigations created during this browser's
 * guest session onto the signed-in account. Only cases owned by the guest id
 * in the signed HttpOnly cookie are moved; the guest row is then removed.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "account:claim", limit: 10, windowMs: 60_000 },
    });
    if (ctx.kind !== "account") {
      throw new HttpError(400, "Sign in to an account before claiming guest investigations.", "account_required");
    }
    const guestId = readSessionId(request, ctx.config);
    if (!guestId || guestId === ctx.sid) {
      return jsonOk({ casesMoved: 0 });
    }
    const result = await ctx.store.claimGuestData(guestId, ctx.sid);
    await ctx.store.recordAudit({
      actorRef: ctx.sid,
      action: "account.guest_claimed",
      targetType: "user",
      targetRef: ctx.sid,
      metadata: { casesMoved: result.casesMoved },
    });
    const response = jsonOk({ casesMoved: result.casesMoved });
    // The guest session is now empty; clear its cookie.
    response.cookies.set(SESSION_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: ctx.config.isProduction,
      path: "/",
      maxAge: 0,
    });
    return response;
  } catch (error) {
    return handleRouteError(error);
  }
}
