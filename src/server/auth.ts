import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { hasAuthCookie, resolveAccountSession } from "./auth-better";
import { getConfig, type AppConfig } from "./config";
import { getStore } from "./db";
import { HttpError } from "./http";
import { clientIp, assertSameOrigin, enforceRateLimit, checkRateLimit } from "./security";
import { readSessionId } from "./session";
import type { AppRole, CaseStore, UserRecord } from "./store";

export interface AuthContext {
  /** Owner key: the account user id for signed-in accounts, guest id otherwise. */
  sid: string;
  user: UserRecord;
  kind: "account" | "guest";
  role: AppRole;
  config: AppConfig;
  store: CaseStore;
  /** Better Auth session id for account principals (used for session management). */
  authSessionId?: string;
}

export interface AuthOptions {
  /** Per-session limit applied before the handler runs. */
  rate?: { scope: string; limit: number; windowMs: number };
  /** Per-IP limit (used for unauthenticated/session bootstrap endpoints). */
  ipRate?: { scope: string; limit: number; windowMs: number };
}

export interface StaffContext {
  /** Audit actor reference: account user id or "reviewer:token". */
  actorRef: string;
  role: AppRole | "token";
  config: AppConfig;
  store: CaseStore;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) {
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

/** True when a configured reviewer token header matches (API clients only). */
export function hasValidReviewerToken(request: Pick<Request, "headers">, config: AppConfig): boolean {
  if (!config.reviewerToken || config.reviewerToken.length < 8) return false;
  const supplied = request.headers.get("x-reviewer-token") ?? "";
  return Boolean(supplied) && safeEqual(supplied, config.reviewerToken);
}

/**
 * Resolves the signed-in account (Better Auth session cookie) if present.
 * Never creates a guest, never throws for anonymous requests.
 */
export async function resolveOptionalAccount(
  request: Pick<NextRequest, "headers">,
  config?: AppConfig,
): Promise<AuthContext | null> {
  if (!hasAuthCookie(request)) return null;
  const account = await resolveAccountSession(request);
  if (!account) return null;
  const cfg = config ?? getConfig();
  const store = await getStore(cfg);
  if (store.kind !== "postgres") {
    throw new HttpError(
      503,
      "Account sign-in requires STORAGE_MODE=postgres. The in-memory store is guest-only for development and tests.",
      "accounts_require_postgres",
    );
  }
  const user = await store.getUser(account.userId);
  if (!user) {
    throw new HttpError(401, "Your account session is no longer valid. Sign in again.", "account_missing");
  }
  return { sid: user.id, user, kind: "account", role: user.role, config: cfg, store, authSessionId: account.sessionId };
}

/**
 * Common guard for API handlers: same-origin for mutating methods, signed
 * session cookie (account or guest), rate limits and lazy user row creation. Throws HttpError.
 */
export async function requireAuth(request: NextRequest, options: AuthOptions = {}): Promise<AuthContext> {
  const config = getConfig();
  assertSameOrigin(request, config);

  const ip = clientIp(request);
  if (options.ipRate) {
    enforceRateLimit(options.ipRate.scope, ip, options.ipRate.limit, options.ipRate.windowMs);
  }

  const account = await resolveOptionalAccount(request, config);
  if (account) {
    if (options.rate) {
      enforceRateLimit(options.rate.scope, account.sid, options.rate.limit, options.rate.windowMs);
    }
    return account;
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
  return { sid, user, kind: "guest", role: "user", config, store };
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

const STAFF_ROLES: AppRole[] = ["admin", "reviewer"];

/**
 * Role-based guard for the human review queue and AI evaluation surfaces.
 * Allows an account with role reviewer/admin, or the legacy operator
 * `x-reviewer-token` header when REVIEWER_TOKEN is configured.
 */
export async function requireStaff(request: NextRequest, options: AuthOptions = {}): Promise<StaffContext> {
  const config = getConfig();
  assertSameOrigin(request, config);
  const ip = clientIp(request);
  enforceRateLimit(options.ipRate?.scope ?? "staff:ip", ip, options.ipRate?.limit ?? 120, options.ipRate?.windowMs ?? 60_000);

  if (hasAuthCookie(request)) {
    const account = await resolveOptionalAccount(request, config);
    if (account && STAFF_ROLES.includes(account.role)) {
      return { actorRef: account.sid, role: account.role, config, store: account.store };
    }
    if (account && !hasValidReviewerToken(request, config)) {
      throw new HttpError(
        403,
        "This area is limited to authorized reviewers and administrators. Ask an operator to grant your account a reviewer role.",
        "staff_forbidden",
      );
    }
  }

  if (hasValidReviewerToken(request, config)) {
    const store = await getStore(config);
    return { actorRef: "reviewer:token", role: "token", config, store };
  }

  throw new HttpError(
    401,
    "Staff access requires an authorized reviewer or administrator account. Sign in to continue.",
    "staff_required",
  );
}
