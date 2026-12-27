import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import type { AppConfig } from "./config";
import type { UserRecord } from "./store";

export const SESSION_COOKIE = "fs_session";
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const SID_PATTERN = /^usr_[a-f0-9]{24}$/;

function signPayload(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`fs-session:${payload}`).digest("base64url");
}

/** Creates a signed, expiring session token containing only a random subject id. */
export function createSessionToken(sid: string, secret: string, nowMs: number = Date.now()): string {
  if (!SID_PATTERN.test(sid)) throw new Error("Invalid session subject id.");
  const payload = Buffer.from(
    JSON.stringify({ sid, exp: Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS }),
    "utf8",
  ).toString("base64url");
  return `${payload}.${signPayload(payload, secret)}`;
}

/** Verifies signature and expiry. Returns the subject id or null. */
export function verifySessionToken(token: string, secret: string, nowMs: number = Date.now()): string | null {
  if (!token || token.length > 1024) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature) return null;
  const expected = signPayload(payload, secret);
  const a = Buffer.from(signature, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      sid?: unknown;
      exp?: unknown;
    };
    if (typeof decoded.sid !== "string" || !SID_PATTERN.test(decoded.sid)) return null;
    if (typeof decoded.exp !== "number" || decoded.exp * 1000 <= nowMs) return null;
    return decoded.sid;
  } catch {
    return null;
  }
}

export function readSessionId(request: Pick<NextRequest, "cookies">, config: AppConfig): string | null {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifySessionToken(token, config.sessionSecret);
}

export function sessionCookieOptions(config: AppConfig) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: config.isProduction,
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  };
}

/** Public projection of the signed-in user. Never includes hashes or raw phone numbers. */
export function publicUser(user: UserRecord) {
  return {
    displayName: user.name === "Guest" && user.isGuest ? null : user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    image: user.image,
    role: user.role,
    preferredLanguage: user.preferredLanguage,
    isGuest: user.isGuest,
    phoneVerified: Boolean(user.phoneVerifiedAt),
    phoneMasked: user.phoneVerifiedAt ? user.phoneMasked : null,
    createdAt: user.createdAt,
  };
}
