import { afterEach, describe, expect, it } from "vitest";
import { getConfig } from "@/server/config";
import { checkIpRate } from "@/server/auth";
import {
  assertSameOrigin,
  checkRateLimit,
  clientIp,
  enforceRateLimit,
  resetRateLimits,
} from "@/server/security";
import { HttpError } from "@/server/http";

const config = getConfig();

function requestWithOrigin(origin: string, method = "POST"): Request {
  return new Request("http://localhost:3000/api", {
    method,
    headers: { origin },
  });
}

describe("assertSameOrigin", () => {
  afterEach(() => {
    resetRateLimits();
  });

  it("does not throw for a request whose Origin matches the configured appOrigin", () => {
    expect(() => assertSameOrigin(requestWithOrigin(config.appOrigin), config)).not.toThrow();
  });

  it("throws for a request with a different Origin", () => {
    const request = requestWithOrigin("http://evil.example.com");
    expect(() => assertSameOrigin(request, config)).toThrow(HttpError);
    expect(() => assertSameOrigin(request, config)).toThrow(/origin does not match/);
  });

  it("throws for a mutating request without an Origin header", () => {
    const request = new Request("http://localhost:3000/api", { method: "POST" });
    expect(() => assertSameOrigin(request, config)).toThrow(HttpError);
  });

  it("allows safe methods regardless of Origin", () => {
    expect(() =>
      assertSameOrigin(new Request("http://localhost:3000/api", { method: "GET" }), config),
    ).not.toThrow();
  });
});

describe("rate limiting", () => {
  afterEach(() => {
    resetRateLimits();
  });

  it("enforceRateLimit allows up to the limit and then throws", () => {
    enforceRateLimit("scope-a", "key-1", 2, 60000);
    enforceRateLimit("scope-a", "key-1", 2, 60000);
    expect(() => enforceRateLimit("scope-a", "key-1", 2, 60000)).toThrow(HttpError);
    expect(() => enforceRateLimit("scope-a", "key-1", 2, 60000)).toThrow(/Too many requests/);
  });

  it("checkRateLimit reports the limit as exceeded", () => {
    const first = checkRateLimit("scope-b", "key-2", 1, 60000);
    expect(first.allowed).toBe(true);
    const second = checkRateLimit("scope-b", "key-2", 1, 60000);
    expect(second.allowed).toBe(false);
    expect(second.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it("enforces limits per scope/key pair", () => {
    enforceRateLimit("scope-c", "key-3", 1, 60000);
    expect(() => enforceRateLimit("scope-c", "key-3", 1, 60000)).toThrow();
    // A different key is unaffected.
    expect(() => enforceRateLimit("scope-c", "key-4", 1, 60000)).not.toThrow();
  });
});

describe("checkIpRate", () => {
  afterEach(() => {
    resetRateLimits();
  });

  it("allows one request per IP and then throws", () => {
    const first = new Request("http://localhost:3000/api", {
      headers: { "x-forwarded-for": "1.2.3.4" },
    });
    checkIpRate(first, "ip-scope", 1, 60000);
    expect(() =>
      checkIpRate(
        new Request("http://localhost:3000/api", { headers: { "x-forwarded-for": "1.2.3.4" } }),
        "ip-scope",
        1,
        60000,
      ),
    ).toThrow(HttpError);
    // A different IP is unaffected.
    expect(() =>
      checkIpRate(
        new Request("http://localhost:3000/api", { headers: { "x-forwarded-for": "5.6.7.8" } }),
        "ip-scope",
        1,
        60000,
      ),
    ).not.toThrow();
  });
});

describe("clientIp", () => {
  it("uses the first entry of x-forwarded-for", () => {
    const request = new Request("http://localhost:3000/api", {
      headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8" },
    });
    expect(clientIp(request)).toBe("1.2.3.4");
  });

  it("falls back to x-real-ip and then local", () => {
    const request = new Request("http://localhost:3000/api", {
      headers: { "x-real-ip": "9.9.9.9" },
    });
    expect(clientIp(request)).toBe("9.9.9.9");
    const localRequest = new Request("http://localhost:3000/api");
    expect(clientIp(localRequest)).toBe("local");
  });
});
