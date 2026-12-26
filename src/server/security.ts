import type { AppConfig } from "./config";
import { HttpError } from "./http";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Same-origin enforcement for state-changing requests. Browsers always attach
 * an Origin header to cross-origin and same-origin mutating fetch/XHR/form
 * requests; anything that is missing or different is refused.
 */
export function assertSameOrigin(request: Request, config: AppConfig, methodOverride?: string): void {
  const method = (methodOverride ?? request.method ?? "GET").toUpperCase();
  if (SAFE_METHODS.has(method)) return;
  const origin = request.headers.get("origin");
  if (!origin || origin.replace(/\/$/, "") !== config.appOrigin) {
    throw new HttpError(
      403,
      "This request was blocked because its origin does not match this application.",
      "origin_mismatch",
    );
  }
}

/* ── In-process rate limiter (fixed-window counters) ─────────────────────── */

interface RateEntry {
  count: number;
  resetAt: number;
}

const globalRef = globalThis as unknown as { __fixsolutionRate?: Map<string, RateEntry> };
function buckets(): Map<string, RateEntry> {
  if (!globalRef.__fixsolutionRate) globalRef.__fixsolutionRate = new Map();
  return globalRef.__fixsolutionRate;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export function checkRateLimit(
  scope: string,
  key: string,
  limit: number,
  windowMs: number,
  nowMs: number = Date.now(),
): RateLimitResult {
  const map = buckets();
  const bucketKey = `${scope}:${key}`;
  const existing = map.get(bucketKey);
  // Opportunistic cleanup keeps the map bounded in long-running processes.
  if (map.size > 5000) {
    for (const [k, v] of map) {
      if (v.resetAt <= nowMs) map.delete(k);
    }
  }
  if (!existing || existing.resetAt <= nowMs) {
    map.set(bucketKey, { count: 1, resetAt: nowMs + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (existing.count >= limit) {
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)) };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}

export function enforceRateLimit(scope: string, key: string, limit: number, windowMs: number): void {
  const result = checkRateLimit(scope, key, limit, windowMs);
  if (!result.allowed) {
    throw new HttpError(
      429,
      `Too many requests. Please wait ${result.retryAfterSeconds} second(s) and try again.`,
      "rate_limited",
    );
  }
}

export function resetRateLimits(): void {
  buckets().clear();
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip")?.trim() || "local";
}
