import type { NextRequest } from "next/server";
import { NOTICE_VERSION } from "@/domain/constants";
import { profilePatchSchema } from "@/domain/schemas";
import { requireAuth } from "@/server/auth";
import { handleRouteError, jsonOk, parseJsonBody } from "@/server/http";
import { publicUser } from "@/server/session";
import type { ProfilePreferences } from "@/server/store";

export const dynamic = "force-dynamic";

/** GET /api/profile — preferences, consent history and login history for the signed-in principal. */
export async function GET(request: NextRequest) {
  try {
    const ctx = await requireAuth(request);
    const [preferences, consentHistory, loginHistory] = await Promise.all([
      ctx.store.getPreferences(ctx.sid),
      ctx.store.listConsentHistory(ctx.sid),
      ctx.store.listLoginHistory(ctx.sid),
    ]);
    return jsonOk({
      user: publicUser(ctx.user),
      preferences,
      consentHistory,
      loginHistory,
      noticeVersion: NOTICE_VERSION,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

type ConsentPurpose = "location_sharing" | "data_sharing" | "research_model_improvement" | "email_updates";

function changedConsents(before: ProfilePreferences, after: ProfilePreferences): Array<{ purpose: ConsentPurpose; granted: boolean }> {
  const changes: Array<{ purpose: ConsentPurpose; granted: boolean }> = [];
  if (before.shareLocation !== after.shareLocation) changes.push({ purpose: "location_sharing", granted: after.shareLocation });
  if (before.dataSharing !== after.dataSharing) changes.push({ purpose: "data_sharing", granted: after.dataSharing });
  if (before.researchModelImprovement !== after.researchModelImprovement) {
    changes.push({ purpose: "research_model_improvement", granted: after.researchModelImprovement });
  }
  if (before.notifications.emailUpdates !== after.notifications.emailUpdates) {
    changes.push({ purpose: "email_updates", granted: after.notifications.emailUpdates });
  }
  return changes;
}

/**
 * PATCH /api/profile — updates granular preferences. Each toggled consent is
 * appended to the consent history separately; nothing is bundled.
 */
export async function PATCH(request: NextRequest) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "profile:patch", limit: 60, windowMs: 60_000 },
    });
    const input = await parseJsonBody(request, profilePatchSchema);
    const before = await ctx.store.getPreferences(ctx.sid);
    const after = await ctx.store.updatePreferences(ctx.sid, input);
    const recorded: ConsentPurpose[] = [];
    for (const change of changedConsents(before, after)) {
      await ctx.store.recordUserConsent(ctx.sid, {
        purpose: change.purpose,
        granted: change.granted,
        noticeVersion: NOTICE_VERSION,
      });
      recorded.push(change.purpose);
    }
    await ctx.store.recordAudit({
      actorRef: ctx.sid,
      action: "profile.preferences_updated",
      targetType: "user",
      targetRef: ctx.sid,
      metadata: { fields: Object.keys(input), consentChanges: recorded },
    });
    const [consentHistory, loginHistory] = await Promise.all([
      ctx.store.listConsentHistory(ctx.sid),
      ctx.store.listLoginHistory(ctx.sid),
    ]);
    return jsonOk({
      user: publicUser(ctx.user),
      preferences: after,
      consentHistory,
      loginHistory,
      recordedConsents: recorded,
      noticeVersion: NOTICE_VERSION,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
