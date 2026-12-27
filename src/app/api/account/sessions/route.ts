import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth";
import { HttpError, handleRouteError, jsonOk } from "@/server/http";
import { getPrisma } from "@/server/prisma";

export const dynamic = "force-dynamic";

export interface AccountSessionInfo {
  id: string;
  current: boolean;
  createdAt: string;
  expiresAt: string;
  userAgent: string | null;
}

/** GET /api/account/sessions — active Better Auth sessions for the signed-in account. */
export async function GET(request: NextRequest) {
  try {
    const ctx = await requireAuth(request);
    if (ctx.kind !== "account") return jsonOk({ sessions: [] });
    const rows = await getPrisma().session.findMany({
      where: { userId: ctx.sid, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { id: true, createdAt: true, expiresAt: true, userAgent: true },
    });
    return jsonOk({
      sessions: rows.map((row) => ({
        id: row.id,
        current: row.id === ctx.authSessionId,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        userAgent: row.userAgent ? row.userAgent.replace(/[\r\n\t]/g, " ").slice(0, 120) : null,
      })),
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

/** DELETE /api/account/sessions — signs out every other device/session. */
export async function DELETE(request: NextRequest) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "account:sessions", limit: 20, windowMs: 60_000 },
    });
    if (ctx.kind !== "account") {
      throw new HttpError(400, "Sign in to an account to manage sessions.", "account_required");
    }
    const result = await getPrisma().session.deleteMany({
      where: { userId: ctx.sid, ...(ctx.authSessionId ? { id: { not: ctx.authSessionId } } : {}) },
    });
    await ctx.store.recordAudit({
      actorRef: ctx.sid,
      action: "auth.sessions_revoked",
      targetType: "user",
      targetRef: ctx.sid,
      metadata: { revoked: result.count, scope: "others" },
    });
    return jsonOk({ revoked: result.count });
  } catch (error) {
    return handleRouteError(error);
  }
}
