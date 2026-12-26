import type { NextRequest } from "next/server";
import { getConfig, type AppConfig } from "./config";
import { getStore } from "./db";
import { HttpError } from "./http";
import { clientIp, assertSameOrigin, enforceRateLimit, checkRateLimit } from "./security";
import { readSessionId } from "./session";
import type { CaseStore, UserRecord } from "./store";

export interface AuthContext {
  sid: string;
  user: UserRecord;
  config: AppConfig;
  store: CaseStore;
}

export interface AuthOptions {
  /** Per-session limit applied before the handler runs. */
  rate?: { scope: string; limit: number; windowMs: number };
  /** Per-IP limit (used for unauthenticated/session bootstrap endpoints). */
  ipRate?: { scope: string; limit: number; windowMs: number };
}

/**
 * Common guard for API handlers: same-origin for mutating methods, signed
 * session cookie, rate limits and lazy user row creation. Throws HttpError.
 */
export async function requireAuth(request: NextRequest, options: AuthOptions = {}): Promise<AuthContext> {
  const config = getConfig();
  assertSameOrigin(request, config);

  const ip = clientIp(request);
  if (options.ipRate) {
    enforceRateLimit(options.ipRate.scope, ip, options.ipRate.limit, options.ipRate.windowMs);
  }

  const sid = readSessionId(request, config);
  if (!sid) {
    throw new HttpError(401, "Your session has expired or is missing. Reload the page to start a new session.", "no_session");
  }

  if (options.rate) {
    enforceRateLimit(options.rate.scope, sid, options.rate.limit, options.rate.windowMs);
  }

  const store = await getStore(config);
  // Cheap existence check first; memory mode creates the row on demand.
  const user = (await store.getUser(sid)) ?? (await store.ensureUser(sid));
  return { sid, user, config, store };
}

/** Rate-limit helper for the session bootstrap endpoint (keyed by IP). */
export function checkIpRate(request: Request, scope: string, limit: number, windowMs: number): void {
  const ip = clientIp(request);
  const result = checkRateLimit(scope, ip, limit, windowMs);
  if (!result.allowed) {
    throw new HttpError(
      429,
      `Too many requests. Please wait ${result.retryAfterSeconds} second(s) and try again.`,
      "rate_limited",
    );
  }
}
