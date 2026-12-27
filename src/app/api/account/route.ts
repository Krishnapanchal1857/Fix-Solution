import type { NextRequest } from "next/server";
import { accountDeleteSchema } from "@/domain/schemas";
import { requireAuth } from "@/server/auth";
import { getAuth } from "@/server/auth-better";
import { getEvidenceStorage, storageKeyFor } from "@/server/evidence-storage";
import { HttpError, handleRouteError, jsonOk, parseJsonBody } from "@/server/http";
import { getPrisma } from "@/server/prisma";

export const dynamic = "force-dynamic";

const AUTH_COOKIES = ["better-auth.session_token", "__Secure-better-auth.session_token"];

function clearAuthCookies(response: Response, secure: boolean): void {
  for (const name of AUTH_COOKIES) {
    response.headers.append(
      "Set-Cookie",
      `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`,
    );
  }
}

/**
 * DELETE /api/account — permanently deletes a signed-in account and all owned
 * investigations, evidence files, consents, preferences and sessions.
 * Guest data is deleted through DELETE /api/session instead.
 */
export async function DELETE(request: NextRequest) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "account:delete", limit: 10, windowMs: 60_000 },
    });
    if (ctx.kind !== "account") {
      throw new HttpError(400, "This is a guest session. Use Delete all session data instead.", "account_required");
    }
    const input = await parseJsonBody(request, accountDeleteSchema);
    const auth = getAuth();

    // Verify the password before touching any data when the account has one.
    let hasPassword = false;
    try {
      const credential = await getPrisma().account.findFirst({
        where: { userId: ctx.sid, providerId: "credential", password: { not: null } },
        select: { id: true },
      });
      hasPassword = Boolean(credential);
    } catch {
      hasPassword = false;
    }
    if (hasPassword && input.password) {
      try {
        await auth.api.verifyPassword({ body: { password: input.password }, headers: request.headers });
      } catch {
        throw new HttpError(400, "That password is incorrect. Nothing was deleted.", "invalid_password");
      }
    }

    // Collect stored evidence keys before the database rows are removed.
    const storage = getEvidenceStorage(ctx.config);
    const summaries = await ctx.store.listCases(ctx.sid);
    const storageKeys: string[] = [];
    for (const summary of summaries) {
      const record = await ctx.store.getCase(ctx.sid, summary.id).catch(() => null);
      if (!record) continue;
      for (const item of record.state.evidence) {
        if (!item.previewDataUrl) storageKeys.push(storageKeyFor(summary.id, item.id));
      }
    }

    try {
      // Better Auth deletes the user; PostgreSQL cascades cases, events, evidence
      // metadata, approvals, consents, preferences, notification settings, sessions and accounts.
      await auth.api.deleteUser({
        body: input.password ? { password: input.password } : {},
        headers: request.headers,
      });
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : "Account deletion was refused.";
      throw new HttpError(400, `The account could not be deleted: ${message} Nothing was deleted.`, "account_delete_failed");
    }

    for (const summary of summaries) {
      await storage.deleteCase(summary.id).catch(() => undefined);
    }
    for (const key of storageKeys) {
      await storage.delete(key).catch(() => undefined);
    }
    await ctx.store
      .recordAudit({
        actorRef: "deleted-account",
        action: "account.deleted",
        targetType: "user",
        metadata: { casesDeleted: summaries.length, evidenceFilesDeleted: storageKeys.length },
      })
      .catch(() => undefined);

    const response = jsonOk({ ok: true, casesDeleted: summaries.length, evidenceFilesDeleted: storageKeys.length });
    clearAuthCookies(response, ctx.config.isProduction);
    return response;
  } catch (error) {
    return handleRouteError(error);
  }
}
