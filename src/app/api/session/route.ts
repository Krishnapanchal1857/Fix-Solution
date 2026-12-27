import type { NextRequest } from "next/server";
import { updateDisplayNameSchema } from "@/domain/schemas";
import { newId } from "@/domain/state";
import { checkIpRate, requireAuth, resolveOptionalAccount } from "@/server/auth";
import { CaseService } from "@/server/cases";
import { getConfig, perceptionAvailable, plannerAvailable, type AppConfig } from "@/server/config";
import { getStore } from "@/server/db";
import { getEvidenceStorage } from "@/server/evidence-storage";
import { handleRouteError, HttpError, jsonOk, parseJsonBody } from "@/server/http";
import {
  createSessionToken,
  publicUser,
  readSessionId,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "@/server/session";
import type { UserRecord } from "@/server/store";

export const dynamic = "force-dynamic";

function capabilitiesFor(config: AppConfig) {
  const phoneMock = !config.isProduction && config.smsProvider === "mock";
  return {
    storageMode: config.storageMode,
    ephemeralStorage: config.storageMode === "memory",
    accountsAvailable: config.storageMode === "postgres",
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
    emailVerification: {
      available: true,
      provider: config.emailProvider,
      devOutbox: !config.isProduction && config.emailProvider === "console",
      requireVerification: config.requireEmailVerification,
    },
  };
}

function sessionPayload(config: AppConfig, user: UserRecord, kind: "account" | "guest", canClaimGuest: boolean) {
  return {
    user: publicUser(user),
    auth: {
      kind,
      role: user.role,
      canClaimGuest,
      requireEmailVerification: config.requireEmailVerification,
      emailProvider: config.emailProvider,
      devOutbox: !config.isProduction && config.emailProvider === "console",
      accountDeletionRequiresPassword: kind === "account",
    },
    capabilities: capabilitiesFor(config),
  };
}

/**
 * GET /api/session — resolves the signed-in Better Auth account when present;
 * otherwise boots a signed guest session cookie (HttpOnly) and returns the
 * public profile plus which optional capabilities are configured.
 */
export async function GET(request: NextRequest) {
  try {
    const config = getConfig();

    const account = await resolveOptionalAccount(request, config);
    if (account) {
      const guestId = readSessionId(request, config);
      const canClaimGuest = Boolean(guestId && guestId !== account.sid);
      return jsonOk(sessionPayload(config, account.user, "account", canClaimGuest));
    }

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
    const response = jsonOk(sessionPayload(config, user, "guest", false));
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
    const updated = await ctx.store.updateUser(ctx.sid, { name: cleaned ?? "Guest" });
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
 * DELETE /api/session — guest sessions only: withdraw everything and clear the
 * cookie. Signed-in accounts must use DELETE /api/account so credentials,
 * sessions and consent history are removed together.
 */
export async function DELETE(request: NextRequest) {
  try {
    const ctx = await requireAuth(request, { rate: { scope: "session:delete", limit: 10, windowMs: 60_000 } });
    if (ctx.kind === "account") {
      throw new HttpError(
        409,
        "This is a signed-in account. Delete the account from Profile & privacy so sign-in credentials and sessions are removed too.",
        "use_account_delete",
      );
    }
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
