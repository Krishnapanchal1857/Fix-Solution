import { describe, expect, it } from "vitest";
import { createCaseInputSchema } from "@/domain/schemas";
import { createInitialCaseState } from "@/domain/state";
import {
  MAX_DEMO_TOKEN_LENGTH,
  openDemoToken,
  sealDemoToken,
} from "@/server/demo";
import { getConfig } from "@/server/config";

const config = getConfig({
  ...process.env,
  NODE_ENV: "test",
  SESSION_SECRET: "test-only-session-secret-with-enough-length-12345",
});

const otherConfig = getConfig({
  ...process.env,
  NODE_ENV: "test",
  SESSION_SECRET: "a-different-test-only-session-secret-1234567890",
});

const expected = { sid: "sid_demo_1", scenarioId: "pothole" as const };
const now = 1_700_000_000_000;

function state() {
  return createInitialCaseState(
    createCaseInputSchema.parse({
      description: "A large pothole on the main road near the bus stop.",
      language: "en",
      consents: { aiProcessing: true },
    }),
  );
}

function seal(seq = 3, exp = now + 60_000, cfg = config) {
  return sealDemoToken({ sid: expected.sid, scenarioId: expected.scenarioId, exp, seq, state: state() }, cfg);
}

describe("sealed demo token", () => {
  it("roundtrips the case state and sequence number", () => {
    const original = state();
    const token = sealDemoToken(
      { sid: expected.sid, scenarioId: expected.scenarioId, exp: now + 60_000, seq: 3, state: original },
      config,
    );
    expect(token.startsWith("v1.")).toBe(true);
    const opened = openDemoToken(token, expected, config, now);
    expect(opened.seq).toBe(3);
    expect(opened.state.id).toBe(original.id);
    expect(opened.state.createdAt).toBe(original.createdAt);
    expect(opened.state.description).toBe("A large pothole on the main road near the bus stop.");
  });

  it("rejects a tampered ciphertext or authentication tag", () => {
    const token = seal();
    const parts = token.split(".");
    const flip = (value: string) => {
      const first = value[0] === "A" ? "B" : "A";
      return first + value.slice(1);
    };
    expect(() =>
      openDemoToken([parts[0], parts[1], parts[2], flip(parts[3]!)].join("."), expected, config, now),
    ).toThrowError(expect.objectContaining({ code: "demo_token_invalid" }));
    expect(() =>
      openDemoToken([parts[0], parts[1], flip(parts[2]!), parts[3]].join("."), expected, config, now),
    ).toThrowError(expect.objectContaining({ code: "demo_token_invalid" }));
  });

  it("binds the token to the browser session via AAD", () => {
    const token = seal();
    expect(() => openDemoToken(token, { ...expected, sid: "sid_other" }, config, now)).toThrowError(
      expect.objectContaining({ code: "demo_token_invalid" }),
    );
  });

  it("binds the token to the scenario via AAD", () => {
    const token = seal();
    expect(() =>
      openDemoToken(token, { ...expected, scenarioId: "bribe" }, config, now),
    ).toThrowError(expect.objectContaining({ code: "demo_token_invalid" }));
  });

  it("cannot be opened with a different session secret", () => {
    const token = seal();
    expect(() => openDemoToken(token, expected, otherConfig, now)).toThrowError(
      expect.objectContaining({ code: "demo_token_invalid" }),
    );
  });

  it("rejects an expired token", () => {
    const token = seal(3, now - 1);
    expect(() => openDemoToken(token, expected, config, now)).toThrowError(
      expect.objectContaining({ code: "demo_token_expired" }),
    );
  });

  it("rejects missing, malformed and oversized tokens", () => {
    expect(() => openDemoToken("", expected, config, now)).toThrowError(
      expect.objectContaining({ code: "demo_token_invalid" }),
    );
    expect(() => openDemoToken("v1.only.two", expected, config, now)).toThrowError(
      expect.objectContaining({ code: "demo_token_invalid" }),
    );
    expect(() => openDemoToken("v2.a.b.c", expected, config, now)).toThrowError(
      expect.objectContaining({ code: "demo_token_invalid" }),
    );
    expect(() => openDemoToken("v1.a.b." + "x".repeat(MAX_DEMO_TOKEN_LENGTH), expected, config, now)).toThrowError(
      expect.objectContaining({ code: "demo_token_invalid" }),
    );
  });
});
