import { describe, expect, it } from "vitest";
import { applyApproval } from "@/server/case-actions";
import { computeApprovalHash, buildApprovalPreview } from "@/agent/approval";
import type { ApprovalPayloadBasis } from "@/agent/approval";
import { createCaseInputSchema } from "@/domain/schemas";
import { createInitialCaseState } from "@/domain/state";
import type { CaseState, Draft, PendingApproval } from "@/domain/schemas";

function buildBaseState(): CaseState {
  const input = createCaseInputSchema.parse({
    description: "A complaint about a broken streetlight in the area described here.",
    language: "en",
    consents: { aiProcessing: true },
  });
  return createInitialCaseState(input);
}

const base = buildBaseState();

const draft: Draft = {
  id: "draft_1",
  version: 1,
  title: "Draft",
  body: "Some factual text.",
  language: "en",
  claims: [],
  verification: {
    passed: true,
    checkedAt: "2026-01-01T00:00:00.000Z",
    issues: [],
    claimCount: 1,
    mappedClaimCount: 1,
  },
  editedByUser: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function makePending(d: Draft): PendingApproval {
  const pending: PendingApproval = {
    id: "apr_1",
    action: "open_official_channel",
    title: "Open the official channel",
    summary: "Open the official channel for the draft",
    whatWillBeShared: ["The official channel URL"],
    payloadPreview: `Open the official channel for draft ${d.id}`,
    channelName: "Nodal Office",
    channelUrl: "https://channel.example.com",
    draftId: d.id,
    draftVersion: d.version,
    payloadHash: "",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  pending.payloadHash = computeApprovalHash({
    approvalId: pending.id,
    action: pending.action,
    channelName: pending.channelName,
    channelUrl: pending.channelUrl,
    draftId: pending.draftId,
    draftVersion: pending.draftVersion,
    payloadPreview: pending.payloadPreview,
  });
  return pending;
}

function stateWith(patch: Partial<CaseState>): CaseState {
  return { ...base, ...patch } as CaseState;
}

function expectErrorCode(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (e) {
    const err = e as { code?: string };
    expect(err?.code).toBe(code);
    return;
  }
  throw new Error(`Expected function to throw with error code ${code}`);
}

describe("computeApprovalHash", () => {
  const basis: ApprovalPayloadBasis = {
    approvalId: "apr_1",
    action: "open_official_channel",
    channelName: "Nodal Office",
    channelUrl: "https://channel.example.com",
    draftId: "draft_1",
    draftVersion: 1,
    payloadPreview: "Open the official channel for draft draft_1",
  };

  it("is deterministic for the same payload", () => {
    expect(computeApprovalHash(basis)).toBe(computeApprovalHash(basis));
  });

  it("changes the hash when the payloadPreview changes", () => {
    const other = { ...basis, payloadPreview: "Open the official channel for draft draft_2" };
    expect(computeApprovalHash(other)).not.toBe(computeApprovalHash(basis));
  });
});

describe("applyApproval", () => {
  it("throws no_pending_approval when there is no pending request", () => {
    expectErrorCode(() => applyApproval(base, { decision: "approve" }), "no_pending_approval");
  });

  it("throws already_decided when a record with the same payloadHash exists", () => {
    const pending = makePending(draft);
    const st = stateWith({
      draft,
      pendingApproval: pending,
      approvals: [
        {
          id: "apr_rec",
          action: "open_official_channel",
          payloadHash: pending.payloadHash,
          decision: "approved",
          decidedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });
    expectErrorCode(() => applyApproval(st, { decision: "approve" }), "already_decided");
  });

  it("throws approval_mismatch when the payloadPreview was tampered with", () => {
    const pending = makePending(draft);
    const st = stateWith({
      draft,
      pendingApproval: { ...pending, payloadPreview: "tampered preview" },
    });
    expectErrorCode(() => applyApproval(st, { decision: "approve" }), "approval_mismatch");
  });

  it("throws draft_changed when the draft version changed after the request", () => {
    const pending = makePending(draft);
    const st = stateWith({
      draft: { ...draft, version: draft.version + 1 },
      pendingApproval: pending,
    });
    expectErrorCode(() => applyApproval(st, { decision: "approve" }), "draft_changed");
  });

  it("throws draft_unverified when the draft has not passed verification", () => {
    const pending = makePending(draft);
    const unverified = { ...draft, verification: { ...draft.verification, passed: false } };
    const st = stateWith({ draft: unverified, pendingApproval: pending });
    expectErrorCode(() => applyApproval(st, { decision: "approve" }), "draft_unverified");
  });

  it("records an approval when the pending request is valid", () => {
    const pending = makePending(draft);
    const st = stateWith({ draft, pendingApproval: pending });
    const { state: next, record } = applyApproval(st, { decision: "approve" });
    expect(record.decision).toBe("approved");
    expect(next.approvals).toHaveLength(1);
    expect(next.approvals[0]?.payloadHash).toBe(pending.payloadHash);
  });
});

describe("buildApprovalPreview", () => {
  it("includes a handoff-only notice and the draft body", () => {
    const preview = buildApprovalPreview({
      draftBody: "Some draft text.",
      channelName: "Nodal Office portal",
      channelUrl: "https://channel.example.com",
      legalRecordIds: ["rec_1"],
      authorityName: "Nodal Office",
    });
    expect(preview).toContain("This is a handoff only");
    expect(preview).toContain("Some draft text.");
  });
});
