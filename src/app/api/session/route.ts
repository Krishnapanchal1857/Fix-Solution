import type { NextRequest } from "next/server";
import { updateDisplayNameSchema } from "@/domain/schemas";
import { newId } from "@/domain/state";
import { checkIpRate, requireAuth } from "@/server/auth";
import { CaseService } from "@/server/cases";
import { getConfig, perceptionAvailable, plannerAvailable } from "@/server/config";
import { getStore } from "@/server/db";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { handleRouteError, jsonOk, parseJsonBody } from "@/server/http";
import {
  createSessionToken,
  publicUser,
  readSessionId,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "@/server/session";

export const dynamic = "force-dynamic";

/**
 * GET /api/session — boots a signed guest session (cookie is HttpOnly) and
 * returns the public profile plus which optional capabilities are configured.
 */
export async function GET(request: NextRequest) {
  try {
    const config = getConfig();
    const store = await getStore(config);
    let sid = readSessionId(request, config);
    let user = sid ? await store.getUser(sid) : null;
    let issueCookie = false;
    if (!sid || !user) {
      checkIpRate(request, "session:create", 60, 60_000);
      sid = newId("usr");
      user = await store.ensureUser(sid);
      issueCookie = true;
    }
    const phoneMock = !config.isProduction && config.smsProvider === "mock";
    const response = jsonOk({
      user: publicUser(user),
      capabilities: {
        storageMode: config.storageMode,
        ephemeralStorage: config.storageMode === "memory",
        phoneVerification: {
          available: phoneMock,
          mode: config.smsProvider,
          reason: phoneMock
            ? "Development mock only — no SMS is sent."
            : config.isProduction
              ? "Unavailable: no SMS provider is configured in this build."
              : "Disabled: set SMS_PROVIDER=mock in development to use the local mock.",
        },
        geminiPlanner: plannerAvailable(config),
        geminiPerception: perceptionAvailable(config),
        aiPerceptionEnabled: config.aiPerceptionEnabled,
        reviewQueue: Boolean(config.reviewerToken && config.reviewerToken.length >= 8),
        geminiKeyConfigured: Boolean(config.geminiApiKey),
      },
    });
    if (issueCookie) {
      response.cookies.set(SESSION_COOKIE, createSessionToken(sid!, config.sessionSecret), sessionCookieOptions(config));
    }
    return response;
  } catch (error) {
    return handleRouteError(error);
  }
}

/** PATCH /api/session — optional display name (no identity verification is implied). */
export async function PATCH(request: NextRequest) {
  try {
    const ctx = await requireAuth(request, { rate: { scope: "session:patch", limit: 30, windowMs: 60_000 } });
    const input = await parseJsonBody(request, updateDisplayNameSchema);
    const cleaned = input.displayName && input.displayName.trim().length > 0 ? input.displayName.trim().slice(0, 60) : null;
    const updated = await ctx.store.updateUser(ctx.sid, { displayName: cleaned });
    await ctx.store.recordAudit({
      actorRef: ctx.sid,
      action: "profile.updated",
      targetType: "user",
      targetRef: ctx.sid,
      metadata: { displayNameSet: cleaned !== null },
    });
    return jsonOk({ user: updated ? publicUser(updated) : null });
  } catch (error) {
    return handleRouteError(error);
  }
}

/**
 * DELETE /api/session — withdraw everything: deletes every case owned by this
 * guest session (state, events, evidence files, review links stay detached)
 * and clears the session cookie.
 */
export async function DELETE(request: NextRequest) {
  try {
    const ctx = await requireAuth(request, { rate: { scope: "session:delete", limit: 10, windowMs: 60_000 } });
    const service = new CaseService(ctx.config, ctx.store, getEvidenceStorage(ctx.config));
    const cases = await ctx.store.listCases(ctx.sid);
    for (const item of cases) {
      await service.deleteCase(ctx.sid, item.id).catch(() => undefined);
    }
    const result = await ctx.store.deleteAllUserData(ctx.sid);
    await ctx.store.recordAudit({
      actorRef: "deleted-session",
      action: "session.data_deleted",
      targetType: "user",
      metadata: { casesDeleted: Math.max(result.casesDeleted, cases.length) },
    });
    const response = jsonOk({ ok: true, deletedCases: Math.max(result.casesDeleted, cases.length) });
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
