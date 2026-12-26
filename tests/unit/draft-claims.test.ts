import { describe, expect, it } from "vitest";
import { composeDraftBody, splitClaimUnits, verifyDraftBody } from "@/agent/draft";
import { createCaseInputSchema } from "@/domain/schemas";
import { createInitialCaseState } from "@/domain/state";
import type { CaseState } from "@/domain/schemas";

function buildBaseState(): CaseState {
  const input = createCaseInputSchema.parse({
    description: "A complaint about a broken streetlight in the area described here.",
    language: "en",
    consents: { aiProcessing: true },
  });
  const base = createInitialCaseState(input);
  return {
    ...base,
    facts: [],
    legalMatches: [],
    authorities: [],
    officialChannel: null,
    draft: null,
    pendingApproval: null,
    approvals: [],
    pendingQuestion: null,
    clarifications: [],
  } as CaseState;
}

function issueCodes(state: CaseState, body: string) {
  const { verification } = verifyDraftBody(state, body);
  return verification.issues.map((issue) => issue.code);
}

function blockingCodes(state: CaseState, body: string) {
  const { verification } = verifyDraftBody(state, body);
  return verification.issues.filter((issue) => issue.severity === "blocking").map((issue) => issue.code);
}

describe("splitClaimUnits", () => {
  it("skips salutation and heading lines and keeps other lines as claim units", () => {
    const body = [
      "To,",
      "Dear Sir,",
      "Regards,",
      "Subject: extra details",
      "",
      "I am sharing a factual account.",
      "This is an allegation about a delay.",
    ].join("\n");
    expect(splitClaimUnits(body)).toEqual([
      "I am sharing a factual account.",
      "This is an allegation about a delay.",
    ]);
  });

  it("strips bullets from claim lines", () => {
    const units = splitClaimUnits("- bullet line here.\nAnother plain sentence.");
    expect(units).toEqual(["bullet line here.", "Another plain sentence."]);
  });
});

describe("verifyDraftBody with an empty registry", () => {
  const state = buildBaseState();

  it("flags a URL that is not in the registry", () => {
    expect(issueCodes(state, "See https://example.com/law for details.")).toContain("unsupported_url");
    expect(blockingCodes(state, "See https://example.com/law for details.")).toContain("unsupported_url");
  });

  it("flags a section citation with no eligible legal match", () => {
    expect(issueCodes(state, "As per Section 144 of the rules.")).toContain("unsupported_section_citation");
  });

  it("flags a deadline phrase with no basis in facts or sources", () => {
    expect(issueCodes(state, "The repair should be completed within 30 days.")).toContain("unsupported_deadline");
  });

  it("flags a phone number that is not in facts or registry entries", () => {
    expect(issueCodes(state, "Contact 9876543210 for details.")).toContain("unsupported_phone");
  });

  it("blocks an overclaim phrase", () => {
    expect(issueCodes(state, "The food is safe to eat.")).toContain("blocked_claim");
  });

  it("lets a composed template body pass verification", () => {
    const composed = composeDraftBody(state);
    const { verification } = verifyDraftBody(state, composed.body);
    expect(verification.passed).toBe(true);
  });
});
