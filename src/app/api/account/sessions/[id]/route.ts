import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth";
import { HttpError, handleRouteError, jsonOk } from "@/server/http";
import { getPrisma } from "@/server/prisma";

export const dynamic = "force-dynamic";

/** DELETE /api/account/sessions/[id] — revokes one owned session (idempotent, ownership-scoped). */
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "account:sessions", limit: 30, windowMs: 60_000 },
    });
    if (ctx.kind !== "account") {
      throw new HttpError(400, "Sign in to an account to manage sessions.", "account_required");
    }
    const { id } = await context.params;
    const result = await getPrisma().session.deleteMany({ where: { id, userId: ctx.sid } });
    if (result.count === 0) throw new HttpError(404, "Session not found.", "session_not_found");
    await ctx.store.recordAudit({
      actorRef: ctx.sid,
      action: "auth.session_revoked",
      targetType: "session",
      targetRef: id === ctx.authSessionId ? "current" : "other",
    });
    const response = jsonOk({ revoked: result.count, current: id === ctx.authSessionId });
    if (id === ctx.authSessionId) {
      for (const name of ["better-auth.session_token", "__Secure-better-auth.session_token"]) {
        response.cookies.set(name, "", { httpOnly: true, sameSite: "lax", secure: ctx.config.isProduction, path: "/", maxAge: 0 });
      }
    }
    return response;
  } catch (error) {
    return handleRouteError(error);
  }
}
