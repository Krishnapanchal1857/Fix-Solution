import type { NextRequest } from "next/server";
import { getConfig } from "@/server/config";
import { readDevOutbox } from "@/server/email";
import { handleRouteError, HttpError, jsonOk } from "@/server/http";
import { checkIpRate } from "@/server/auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/dev/outbox?email=... — development-only capture of transactional
 * emails (verification, magic link, password reset). Disabled in production and
 * whenever a real SMTP transport is configured.
 */
export async function GET(request: NextRequest) {
  try {
    const config = getConfig();
    if (config.isProduction || config.emailProvider !== "console") {
      throw new HttpError(404, "Not available.", "not_found");
    }
    checkIpRate(request, "dev:outbox", 60, 60_000);
    const email = new URL(request.url).searchParams.get("email") ?? undefined;
    return jsonOk({
      mode: "development_outbox",
      notice: "Development outbox only: no real email was sent. Links are shown here because EMAIL_PROVIDER=console in a non-production environment.",
      messages: readDevOutbox(email, 20),
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
