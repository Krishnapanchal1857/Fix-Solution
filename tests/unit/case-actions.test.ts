import { describe, expect, it } from "vitest";
import { applyRespond, applyStatusAction } from "@/server/case-actions";
import { createCaseInputSchema } from "@/domain/schemas";
import { createInitialCaseState } from "@/domain/state";
import type { CaseState } from "@/domain/schemas";

function buildBaseState(): CaseState {
  const input = createCaseInputSchema.parse({
    description: "A complaint about a broken streetlight in the area described here.",
    language: "en",
    consents: { aiProcessing: true },
  });
  return createInitialCaseState(input);
}

const base = buildBaseState();

function stateWith(patch: Partial<CaseState>): CaseState {
  return { ...base, ...patch } as CaseState;
}

function makeOfficialChannel() {
  return {
    authorityName: "Nodal Office",
    channelName: "Nodal Office portal",
    url: "https://nodal.example.com",
    instructions: ["Open the portal"],
    handoffReadyAt: "2026-01-01T00:00:00.000Z",
    isSimulation: false,
  };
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

describe("applyStatusAction user_reported_submitted", () => {
  it("throws no_handoff when there is no official channel", () => {
    expectErrorCode(() => applyStatusAction(base, { action: "user_reported_submitted" }), "no_handoff");
  });

  it("throws not_approved when the status is not APPROVED", () => {
    const st = stateWith({ status: "DRAFT", officialChannel: makeOfficialChannel() });
    expectErrorCode(() => applyStatusAction(st, { action: "user_reported_submitted" }), "not_approved");
  });

  it("records the submission when the handoff is approved", () => {
    const st = stateWith({ status: "APPROVED", officialChannel: makeOfficialChannel() });
    const { state: next, events } = applyStatusAction(st, {
      action: "user_reported_submitted",
      referenceNumber: "REF-1",
    });
    expect(next.status).toBe("USER_REPORTED_SUBMITTED");
    expect(next.reference?.number).toBe("REF-1");
    expect(next.reference?.confirmedByUser).toBe(true);
    expect(next.flags).toContain("user_reported_submitted");
    expect(events).toHaveLength(1);
    expect(events[0]?.summary).toMatch(/user-reported/i);
  });
});

describe("applyStatusAction schedule_follow_up", () => {
  it("throws follow_up_in_past for a past follow-up time", () => {
    expectErrorCode(
      () => applyStatusAction(base, { action: "schedule_follow_up", followUpAt: "2020-01-01T00:00:00.000Z" }),
      "follow_up_in_past",
    );
  });

  it("throws follow_up_in_past when the follow-up is not more than the lead time away", () => {
    const at = new Date(Date.now() + 30_000).toISOString();
    expectErrorCode(() => applyStatusAction(base, { action: "schedule_follow_up", followUpAt: at }), "follow_up_in_past");
  });

  it("throws missing_follow_up_time when followUpAt is absent", () => {
    expectErrorCode(() => applyStatusAction(base, { action: "schedule_follow_up" }), "missing_follow_up_time");
  });

  it("schedules a valid future follow-up", () => {
    const at = new Date(Date.now() + 120_000).toISOString();
    const { state: next, events } = applyStatusAction(base, { action: "schedule_follow_up", followUpAt: at });
    expect(next.followUp?.status).toBe("scheduled");
    const fuEvent = events.find((e) => e.type === "follow_up.updated");
    expect(fuEvent).toBeDefined();
    expect(fuEvent?.summary).toMatch(/nothing will be sent/i);
  });
});

describe("applyRespond", () => {
  it("answers a pending question and clears it", () => {
    const st = stateWith({
      pendingQuestion: {
        id: "q_1",
        question: "Which area?",
        reason: "clarify",
        kind: "clarification",
        allowFreeText: true,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    });
    const next = applyRespond(st, { answer: "Main road near the market" });
    expect(next.pendingQuestion).toBeNull();
    expect(next.clarifications).toHaveLength(1);
    expect(next.clarifications[0]?.answer).toBe("Main road near the market");
    expect(next.status).toBe("INVESTIGATING");
  });

  it("throws no_pending_question when there is no pending question", () => {
    expectErrorCode(() => applyRespond(base, { answer: "Yes" }), "no_pending_question");
  });
});
