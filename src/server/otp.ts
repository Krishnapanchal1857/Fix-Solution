import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { AppConfig } from "./config";
import { HttpError } from "./http";
import type { CaseStore, UserRecord } from "./store";

/**
 * Optional phone verification.
 *
 * No SMS provider is configured in this build. The only implementation is a
 * non-production mock: the code is generated server-side and returned to the
 * client only when NODE_ENV is not "production" and SMS_PROVIDER=mock.
 * A phone verification is a phone check only — it says nothing about identity.
 */

interface PendingOtp {
  codeHash: string;
  expiresAt: number;
  attempts: number;
}

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;

const globalRef = globalThis as unknown as { __fixsolutionOtp?: Map<string, PendingOtp> };
function otpStore(): Map<string, PendingOtp> {
  if (!globalRef.__fixsolutionOtp) globalRef.__fixsolutionOtp = new Map();
  return globalRef.__fixsolutionOtp;
}

export function resetOtpForTests(): void {
  otpStore().clear();
}

/** Normalises an Indian mobile number to E.164 (+91XXXXXXXXXX). Returns null when invalid. */
export function normalizePhone(raw: string): { e164: string; masked: string } | null {
  const trimmed = raw.trim();
  let digits = trimmed.replace(/[\s\-()]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (digits.length === 10 && /^[6-9]/.test(digits)) digits = `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) digits = `91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith("91")) {
    const national = digits.slice(2);
    if (!/^[6-9]\d{9}$/.test(national)) return null;
    return { e164: `+${digits}`, masked: `+91 ••••••${national.slice(-4)}` };
  }
  if (digits.length >= 10 && digits.length <= 15) {
    const national = digits.slice(-10);
    return { e164: `+${digits}`, masked: `••••••${national.slice(-4)}` };
  }
  return null;
}

function hashPhone(e164: string, secret: string): string {
  return createHmac("sha256", secret).update(`phone:${e164}`).digest("hex");
}

function hashCode(sid: string, phoneHash: string, code: string, secret: string): string {
  return createHmac("sha256", secret).update(`otp:${sid}:${phoneHash}:${code}`).digest("hex");
}

function assertMockAvailable(config: AppConfig): void {
  if (config.isProduction) {
    throw new HttpError(
      503,
      "Phone verification is unavailable because no SMS provider is configured. This build ships only a non-production mock.",
      "sms_unavailable",
    );
  }
  if (config.smsProvider !== "mock") {
    throw new HttpError(
      503,
      "Phone verification is disabled. Set SMS_PROVIDER=mock in a development environment to use the local mock; no real SMS is ever sent.",
      "sms_disabled",
    );
  }
}

export interface StartOtpResult {
  sent: true;
  mock: true;
  masked: string;
  expiresInSeconds: number;
  /** Present only in non-production mock mode so the flow can be tested without SMS. */
  devCode?: string;
  notice: string;
}

export async function startPhoneVerification(
  sid: string,
  rawPhone: string,
  config: AppConfig,
): Promise<StartOtpResult> {
  assertMockAvailable(config);
  const normalized = normalizePhone(rawPhone);
  if (!normalized) {
    throw new HttpError(400, "Enter a valid mobile number, for example +919876543210.", "invalid_phone");
  }
  const phoneHash = hashPhone(normalized.e164, config.sessionSecret);
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  otpStore().set(sid, {
    codeHash: hashCode(sid, phoneHash, code, config.sessionSecret),
    expiresAt: Date.now() + OTP_TTL_MS,
    attempts: 0,
  });
  return {
    sent: true,
    mock: true,
    masked: normalized.masked,
    expiresInSeconds: Math.round(OTP_TTL_MS / 1000),
    ...(config.isProduction ? {} : { devCode: code }),
    notice:
      "Development mock only: no SMS was sent. The code is returned here because this is a non-production mock provider.",
  };
}

export async function verifyPhoneCode(
  sid: string,
  rawPhone: string,
  code: string,
  config: AppConfig,
  store: CaseStore,
  now: Date = new Date(),
): Promise<UserRecord> {
  assertMockAvailable(config);
  const normalized = normalizePhone(rawPhone);
  if (!normalized) throw new HttpError(400, "Enter a valid mobile number.", "invalid_phone");
  const pending = otpStore().get(sid);
  if (!pending || pending.expiresAt <= now.getTime()) {
    otpStore().delete(sid);
    throw new HttpError(400, "No active verification code. Request a new code.", "otp_expired");
  }
  if (pending.attempts >= OTP_MAX_ATTEMPTS) {
    otpStore().delete(sid);
    throw new HttpError(429, "Too many incorrect attempts. Request a new code.", "otp_attempts_exceeded");
  }
  const phoneHash = hashPhone(normalized.e164, config.sessionSecret);
  const expected = Buffer.from(pending.codeHash, "hex");
  const actual = Buffer.from(hashCode(sid, phoneHash, code.trim(), config.sessionSecret), "hex");
  pending.attempts += 1;
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new HttpError(400, "The code did not match. Check the code and try again.", "otp_mismatch");
  }
  otpStore().delete(sid);
  // The raw phone number is never stored; only an HMAC and a masked label.
  const updated = await store.updateUser(sid, {
    phoneHash,
    phoneMasked: normalized.masked,
    phoneVerifiedAt: now.toISOString(),
  });
  if (!updated) throw new HttpError(401, "Your session has expired. Reload the page to continue.", "no_session");
  await store.recordAudit({
    actorRef: sid,
    action: "phone.verified",
    targetType: "user",
    targetRef: sid,
    metadata: { provider: "mock", phoneMasked: normalized.masked },
  });
  return updated;
}
