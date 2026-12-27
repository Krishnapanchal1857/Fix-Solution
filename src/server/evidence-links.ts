import { createHmac, timingSafeEqual } from "node:crypto";

export const EVIDENCE_LINK_TTL_SECONDS = 300;

interface LinkPayload {
  /** case id */
  c: string;
  /** evidence id */
  e: string;
  /** owner id (user id) */
  o: string;
  /** expiry, unix seconds */
  exp: number;
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`fs-evidence:${payload}`).digest("base64url");
}

/**
 * Creates a short-lived HMAC-signed URL token granting read access to exactly
 * one evidence file of one case for one owner. The token is not a session and
 * cannot be used for any other route or file.
 */
export function createEvidenceLinkToken(
  params: { caseId: string; evidenceId: string; ownerId: string },
  secret: string,
  nowMs: number = Date.now(),
): { token: string; expiresAt: string } {
  const exp = Math.floor(nowMs / 1000) + EVIDENCE_LINK_TTL_SECONDS;
  const payload = Buffer.from(
    JSON.stringify({ c: params.caseId, e: params.evidenceId, o: params.ownerId, exp } satisfies LinkPayload),
    "utf8",
  ).toString("base64url");
  return { token: `${payload}.${sign(payload, secret)}`, expiresAt: new Date(exp * 1000).toISOString() };
}

/** Verifies signature, expiry and bound case/evidence ids. Returns the owner id or null. */
export function verifyEvidenceLinkToken(
  token: string,
  expected: { caseId: string; evidenceId: string },
  secret: string,
  nowMs: number = Date.now(),
): string | null {
  if (!token || token.length > 2048) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature) return null;
  const a = Buffer.from(signature, "utf8");
  const b = Buffer.from(sign(payload, secret), "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<LinkPayload>;
    if (decoded.c !== expected.caseId || decoded.e !== expected.evidenceId) return null;
    if (typeof decoded.o !== "string" || decoded.o.length === 0) return null;
    if (typeof decoded.exp !== "number" || decoded.exp * 1000 <= nowMs) return null;
    return decoded.o;
  } catch {
    return null;
  }
}
