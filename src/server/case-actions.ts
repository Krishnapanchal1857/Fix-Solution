import type {
  ApprovalRecord,
  CaseState,
  Draft,
  StatusActionInput,
} from "@/domain/schemas";
import { computeApprovalHash } from "@/agent/approval";
import { verifyExistingDraft } from "@/agent/draft";
import {
  addFlag,
  newId,
  removeFlagPrefix,
} from "@/domain/state";
import { HttpError } from "./http";

export interface PendingStateEvent {
  type: "status.changed" | "follow_up.updated";
  title: string;
  summary: string;
  output?: Record<string, unknown>;
}

/* ── Clarification answer ────────────────────────────────────────────────── */

export function applyRespond(state: CaseState, input: { answer: string }, now = new Date()): CaseState {
  const pending = state.pendingQuestion;
  if (!pending) {
    throw new HttpError(409, "There is no pending question to answer for this case.", "no_pending_question");
  }
  const answer = input.answer.trim();
  const next = structuredClone(state);
  next.clarifications.push({
    id: newId("cl"),
    questionId: pending.id,
    answer,
    kind: pending.kind,
    createdAt: now.toISOString(),
  });
  next.pendingQuestion = null;

  if (pending.kind === "location") {
    // The user typed an area in direct response to the location question, so
    // this is an area-level location (no coordinates) with that consent recorded.
    next.location = {
      label: answer.slice(0, 240),
      precision: "area",
      source: "user",
      consent: true,
    };
    next.consents.locationAccess = true;
  }
  if (pending.kind === "clarification") {
    addFlag(next, "needs_reclassify");
  }
  next.status = "INVESTIGATING";
  next.nextAction = null;
  next.updatedAt = now.toISOString();
  return next;
}

/* ── Approval decision ───────────────────────────────────────────────────── */

export function applyApproval(
  state: CaseState,
  input: { decision: "approve" | "reject"; note?: string },
  now = new Date(),
): { state: CaseState; record: ApprovalRecord } {
  const pending = state.pendingApproval;
  if (!pending) {
    throw new HttpError(409, "There is no approval request waiting for a decision.", "no_pending_approval");
  }
  if (state.approvals.some((a) => a.payloadHash === pending.payloadHash)) {
    throw new HttpError(409, "This approval request was already decided.", "already_decided");
  }
  // Recompute the hash from the exact payload shown to the user and compare.
  const recomputed = computeApprovalHash({
    approvalId: pending.id,
    action: pending.action,
    channelName: pending.channelName,
    channelUrl: pending.channelUrl,
    draftId: pending.draftId,
    draftVersion: pending.draftVersion,
    payloadPreview: pending.payloadPreview,
  });
  if (recomputed !== pending.payloadHash) {
    throw new HttpError(
      409,
      "The approval payload no longer matches what was shown. Nothing was approved; resume the case to create a fresh request.",
      "approval_mismatch",
    );
  }
  if (!state.draft || state.draft.id !== pending.draftId || state.draft.version !== pending.draftVersion) {
    throw new HttpError(409, "The draft changed after this approval was requested. Nothing was approved.", "draft_changed");
  }
  if (!state.draft.verification.passed) {
    throw new HttpError(409, "The draft has not passed verification. Approval is not possible.", "draft_unverified");
  }

  const next = structuredClone(state);
  const record: ApprovalRecord = {
    id: newId("apr"),
    action: pending.action,
    payloadHash: pending.payloadHash,
    decision: input.decision === "approve" ? "approved" : "rejected",
    ...(input.note && input.note.trim().length > 0 ? { note: input.note.trim().slice(0, 1000) } : {}),
    decidedAt: now.toISOString(),
  };
  next.approvals.push(record);
  if (input.decision === "reject") {
    // Keep the pending approval only when it was approved; a rejected request
    // is closed so the planner finishes instead of offering the same handoff.
    next.pendingApproval = null;
    addFlag(next, "approval_rejected");
  }
  next.updatedAt = now.toISOString();
  return { state: next, record };
}

/* ── Draft editing ───────────────────────────────────────────────────────── */

export function applyDraftEdit(
  state: CaseState,
  input: { body: string },
  now = new Date(),
): CaseState {
  if (!state.draft) {
    throw new HttpError(409, "There is no draft to edit for this case.", "no_draft");
  }
  if (state.status === "REFERRED_TO_EMERGENCY") {
    throw new HttpError(409, "Emergency guidance is active for this case; drafting is paused.", "emergency_active");
  }
  if (state.status === "CLOSED_BY_USER" || state.status === "USER_REPORTED_RESOLVED") {
    throw new HttpError(409, "Reopen the case before editing the draft.", "case_closed");
  }
  const next = structuredClone(state);
  const base: Draft = {
    ...next.draft!,
    version: next.draft!.version + 1,
    body: input.body,
    editedByUser: true,
    updatedAt: now.toISOString(),
  };
  const verified = verifyExistingDraft(next, base, now);
  next.draft = verified;
  addFlag(next, `draft_verification_attempted:${verified.id}:${verified.version}`);
  if (verified.verification.passed) removeFlagPrefix(next, "draft_verification_failed");
  else addFlag(next, "draft_verification_failed");

  // A changed draft invalidates any earlier approval request or handoff.
  next.pendingApproval = null;
  next.officialChannel = null;
  removeFlagPrefix(next, "approval_rejected");
  removeFlagPrefix(next, "demo_simulated_handoff");
  next.status = "INVESTIGATING";
  next.nextAction = null;
  next.updatedAt = now.toISOString();
  return next;
}

/* ── Status, reference and follow-up actions ─────────────────────────────── */

const FOLLOW_UP_MIN_LEAD_MS = 30_000;

export function applyStatusAction(
  state: CaseState,
  input: StatusActionInput,
  now = new Date(),
): { state: CaseState; events: PendingStateEvent[] } {
  const next = structuredClone(state);
  const at = now.toISOString();
  const events: PendingStateEvent[] = [];
  const simulatedPrefix = next.isDemo ? "Simulated in demo — no real agency was contacted. " : "";

  switch (input.action) {
    case "user_reported_submitted": {
      if (!next.officialChannel) {
        throw new HttpError(409, "There is no approved handoff yet. Approval of the handoff is required before you can record a submission.", "no_handoff");
      }
      if (next.status === "USER_REPORTED_SUBMITTED" || next.status === "USER_REPORTED_RESOLVED" || next.status === "FOLLOW_UP_DUE") {
        throw new HttpError(409, "This case is already recorded as submitted by you.", "already_submitted");
      }
      if (next.status !== "APPROVED") {
        throw new HttpError(409, "Record a submission only after the handoff has been approved.", "not_approved");
      }
      const reference = input.referenceNumber?.trim() ? input.referenceNumber.trim().slice(0, 80) : undefined;
      const channel = input.officialChannel?.trim()
        ? input.officialChannel.trim().slice(0, 200)
        : next.officialChannel.channelName;
      next.reference = {
        ...(reference ? { number: reference } : {}),
        channel,
        submittedAt: at,
        confirmedByUser: true,
      };
      next.status = "USER_REPORTED_SUBMITTED";
      next.nextAction =
        "This is recorded as your own report, not agency confirmation. Schedule a follow-up reminder and check the official portal or office for updates.";
      addFlag(next, "user_reported_submitted");
      events.push({
        type: "status.changed",
        title: "You recorded the complaint as submitted",
        summary: `${simulatedPrefix}You reported submitting via ${channel}${reference ? ` (reference ${reference})` : " without a reference number"}. This is user-reported; no agency has confirmed receipt.`,
        output: {
          status: "USER_REPORTED_SUBMITTED",
          reference: reference ?? null,
          channel,
          simulated: next.isDemo,
          provenance: "USER_PROVIDED",
        },
      });
      break;
    }

    case "user_reported_resolved": {
      const allowed = ["USER_REPORTED_SUBMITTED", "FOLLOW_UP_DUE"].includes(next.status);
      if (!allowed) {
        throw new HttpError(409, "Only a case you have recorded as submitted can be marked resolved by you.", "not_submitted");
      }
      next.status = "USER_REPORTED_RESOLVED";
      if (next.followUp?.status === "scheduled") next.followUp.status = "done";
      next.nextAction = "You marked this resolved. Keep any acknowledgement or closure message from the authority for your records.";
      events.push({
        type: "status.changed",
        title: "You marked the issue as resolved",
        summary: `${simulatedPrefix}You reported that the issue was resolved. This is user-reported and has not been verified with any agency.`,
        output: { status: "USER_REPORTED_RESOLVED", simulated: next.isDemo, provenance: "USER_PROVIDED" },
      });
      break;
    }

    case "reopen": {
      const reopenable = [
        "ANALYSIS_COMPLETE",
        "APPROVED",
        "USER_REPORTED_SUBMITTED",
        "FOLLOW_UP_DUE",
        "USER_REPORTED_RESOLVED",
        "CLOSED_BY_USER",
        "PAUSED",
      ];
      if (!reopenable.includes(next.status)) {
        throw new HttpError(409, "This case is not in a state that can be reopened.", "not_reopenable");
      }
      const hadHandoff = Boolean(next.officialChannel);
      next.status = "INVESTIGATING";
      next.officialChannel = null;
      next.pendingApproval = null;
      removeFlagPrefix(next, "approval_rejected");
      removeFlagPrefix(next, "demo_simulated_handoff");
      removeFlagPrefix(next, "analysis_finished");
      if (next.followUp?.status === "scheduled") next.followUp.status = "cancelled";
      next.nextAction = "The case is reopened. Run the investigation again to review the next step.";
      events.push({
        type: "status.changed",
        title: "Case reopened",
        summary: hadHandoff
          ? "You reopened this case. The previous handoff was cleared, so a new approval will be required before any further handoff."
          : "You reopened this case. Run the investigation again to continue.",
        output: { status: "INVESTIGATING", previousHandoffCleared: hadHandoff },
      });
      break;
    }

    case "close": {
      if (next.status === "CLOSED_BY_USER") {
        throw new HttpError(409, "This case is already closed.", "already_closed");
      }
      if (next.status === "REFERRED_TO_EMERGENCY") {
        throw new HttpError(409, "Emergency guidance stays available for this case and the case cannot be closed here.", "emergency_active");
      }
      next.status = "CLOSED_BY_USER";
      next.pendingQuestion = null;
      next.pendingApproval = null;
      if (next.followUp?.status === "scheduled") next.followUp.status = "cancelled";
      next.nextAction = "This case is closed. You can reopen it if you need to continue.";
      events.push({
        type: "status.changed",
        title: "Case closed by you",
        summary: "You closed this case. No further steps will run unless you reopen it. Nothing was submitted to any authority.",
        output: { status: "CLOSED_BY_USER" },
      });
      break;
    }

    case "schedule_follow_up": {
      if (next.status === "CLOSED_BY_USER" || next.status === "REFERRED_TO_EMERGENCY" || next.status === "USER_REPORTED_RESOLVED") {
        throw new HttpError(409, "Follow-up reminders cannot be scheduled for a closed, resolved or emergency case.", "not_schedulable");
      }
      if (!input.followUpAt) {
        throw new HttpError(400, "A follow-up date and time is required.", "missing_follow_up_time");
      }
      const due = new Date(input.followUpAt);
      if (Number.isNaN(due.getTime())) {
        throw new HttpError(400, "The follow-up date is not valid.", "invalid_follow_up_time");
      }
      if (due.getTime() <= now.getTime() + FOLLOW_UP_MIN_LEAD_MS) {
        throw new HttpError(400, "Choose a follow-up time at least a minute in the future.", "follow_up_in_past");
      }
      next.followUp = {
        id: newId("fu"),
        dueAt: due.toISOString(),
        note: input.note?.trim() ? input.note.trim().slice(0, 500) : "Check the status of your complaint with the official channel yourself.",
        status: "scheduled",
        createdAt: at,
      };
      events.push({
        type: "follow_up.updated",
        title: "Follow-up reminder scheduled",
        summary: "A personal reminder was scheduled in this workspace. It is not a legal deadline and nothing will be sent to any authority or contact.",
        output: { dueAt: next.followUp.dueAt, status: "scheduled" },
      });
      break;
    }

    case "complete_follow_up": {
      if (!next.followUp || next.followUp.status !== "scheduled") {
        throw new HttpError(409, "There is no scheduled follow-up to complete.", "no_follow_up");
      }
      next.followUp.status = "done";
      events.push({
        type: "follow_up.updated",
        title: "Follow-up marked as done",
        summary: "You marked the follow-up reminder as done. No authority was contacted.",
        output: { status: "done" },
      });
      break;
    }

    default: {
      throw new HttpError(400, "Unsupported status action.", "unsupported_action");
    }
  }

  next.updatedAt = at;
  return { state: next, events };
}
