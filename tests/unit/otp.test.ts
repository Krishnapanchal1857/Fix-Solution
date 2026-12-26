import { afterEach, describe, expect, it } from "vitest";
import { getConfig } from "@/server/config";
import { MemoryCaseStore } from "@/server/store-memory";
import {
  normalizePhone,
  resetOtpForTests,
  startPhoneVerification,
  verifyPhoneCode,
} from "@/server/otp";

const config = getConfig({
  ...process.env,
  NODE_ENV: "test",
  SMS_PROVIDER: "mock",
  SESSION_SECRET: "test-only-session-secret-with-enough-length-12345",
});

function errorCode(error: unknown): string | undefined {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

afterEach(() => resetOtpForTests());

describe("normalizePhone", () => {
  it("normalises a 10-digit Indian mobile number", () => {
    const result = normalizePhone("9876543210");
    expect(result?.e164).toBe("+919876543210");
    expect(result?.masked).toContain("3210");
    expect(result?.masked).not.toContain("987654");
  });

  it("normalises a +91 number", () => {
    expect(normalizePhone("+91 98765 43210")?.e164).toBe("+919876543210");
  });

  it("rejects non-numeric input", () => {
    expect(normalizePhone("not-a-phone")).toBeNull();
  });
});

describe("phone verification mock", () => {
  it("returns a devCode in non-production mock mode", async () => {
    const result = await startPhoneVerification("sid_1", "9876543210", config);
    expect(result.sent).toBe(true);
    expect(result.mock).toBe(true);
    expect(result.devCode).toMatch(/^\d{6}$/);
    expect(result.masked).toContain("3210");
    expect(JSON.stringify(result)).not.toContain("9876543210");
  });

  it("rejects an invalid phone number", async () => {
    await expect(startPhoneVerification("sid_1", "abc", config)).rejects.toMatchObject({
      code: "invalid_phone",
    });
  });

  it("verifies the correct code and stores only HMAC and masked label", async () => {
    const store = new MemoryCaseStore();
    await store.ensureUser("sid_1");
    const started = await startPhoneVerification("sid_1", "9876543210", config);
    const user = await verifyPhoneCode("sid_1", "9876543210", started.devCode!, config, store);
    expect(user.phoneMasked).toContain("3210");
    expect(user.phoneHash).toMatch(/^[a-f0-9]{64}$/);
    expect(user.phoneVerifiedAt).not.toBeNull();
    expect(JSON.stringify(user)).not.toContain("9876543210");
  });

  it("rejects an incorrect code", async () => {
    const store = new MemoryCaseStore();
    await store.ensureUser("sid_1");
    const started = await startPhoneVerification("sid_1", "9876543210", config);
    const wrong = started.devCode === "000000" ? "111111" : "000000";
    await expect(
      verifyPhoneCode("sid_1", "9876543210", wrong, config, store),
    ).rejects.toMatchObject({ code: "otp_mismatch" });
  });

  it("binds the code to the phone number and session", async () => {
    const store = new MemoryCaseStore();
    await store.ensureUser("sid_1");
    const started = await startPhoneVerification("sid_1", "9876543210", config);
    await expect(
      verifyPhoneCode("sid_1", "9876543211", started.devCode!, config, store),
    ).rejects.toMatchObject({ code: "otp_mismatch" });
    await expect(
      verifyPhoneCode("sid_2", "9876543210", started.devCode!, config, store),
    ).rejects.toMatchObject({ code: "otp_expired" });
  });

  it("rejects an expired code", async () => {
    const store = new MemoryCaseStore();
    await store.ensureUser("sid_1");
    const started = await startPhoneVerification("sid_1", "9876543210", config);
    await expect(
      verifyPhoneCode("sid_1", "9876543210", started.devCode!, config, store, new Date(Date.now() + 11 * 60 * 1000)),
    ).rejects.toMatchObject({ code: "otp_expired" });
  });

  it("rejects verification when no code was requested", async () => {
    const store = new MemoryCaseStore();
    await store.ensureUser("sid_1");
    await expect(
      verifyPhoneCode("sid_1", "9876543210", "123456", config, store),
    ).rejects.toMatchObject({ code: "otp_expired" });
  });

  it("blocks attempts after the retry limit", async () => {
    const store = new MemoryCaseStore();
    await store.ensureUser("sid_1");
    const started = await startPhoneVerification("sid_1", "9876543210", config);
    const wrong = started.devCode === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i += 1) {
      await expect(
        verifyPhoneCode("sid_1", "9876543210", wrong, config, store),
      ).rejects.toMatchObject({ code: "otp_mismatch" });
    }
    expect(errorCode(await verifyPhoneCode("sid_1", "9876543210", started.devCode!, config, store).catch((e) => e))).toBe(
      "otp_attempts_exceeded",
    );
  });

  it("does not allow mock OTP in production", async () => {
    const prodConfig = getConfig({
      ...process.env,
      NODE_ENV: "production",
      SMS_PROVIDER: "mock",
      STORAGE_MODE: "postgres",
      DATABASE_URL: "postgresql://unused",
      SESSION_SECRET: "test-only-session-secret-with-enough-length-12345",
    });
    await expect(startPhoneVerification("sid_1", "9876543210", prodConfig)).rejects.toMatchObject({
      code: "sms_unavailable",
    });
  });
});
