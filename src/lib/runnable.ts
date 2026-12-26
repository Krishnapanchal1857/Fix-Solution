import type { CaseState } from "@/domain/schemas";

/**
 * Client-side mirror of the server's runnability rules (src/server/cases.ts
 * checkRunnable) so the UI can show or hide "Run investigation" consistently.
 * The server always re-checks; this is only a UI hint.
 */
export function clientRunnable(state: CaseState): { ok: true } | { ok: false; reason: string } {
  if (state.status === "REFERRED_TO_EMERGENCY" || state.flags.includes("emergency_exit")) {
    return {
      ok: false,
      reason: "Emergency guidance is active for this case. This investigation will not continue while immediate danger is indicated.",
    };
  }
  if (state.status === "CLOSED_BY_USER") {
    return { ok: false, reason: "This case is closed. Reopen it before running the investigation again." };
  }
  if (state.pendingQuestion) {
    return { ok: false, reason: "Answer the pending question instead of starting a new run." };
  }
  if (
    state.pendingApproval &&
    !state.approvals.some((a) => a.payloadHash === state.pendingApproval!.payloadHash)
  ) {
    return { ok: false, reason: "Decide the pending approval request instead of starting a new run." };
  }
  if (state.budget.steps >= state.budget.maxSteps) {
    return {
      ok: false,
      reason: "The step budget for this case is exhausted. Review the findings and sources so far, or start a new investigation with more detail.",
    };
  }
  const active: CaseState["status"][] = ["DRAFT", "PAUSED", "INVESTIGATING", "NEEDS_INFORMATION", "AWAITING_USER_APPROVAL"];
  if (active.includes(state.status)) return { ok: true };
  if (state.flags.includes("needs_reclassify")) return { ok: true };
  if (
    state.draft &&
    !state.flags.includes(`draft_verification_attempted:${state.draft.id}:${state.draft.version}`)
  ) {
    return { ok: true };
  }
  return {
    ok: false,
    reason: "This case has no pending investigation step. Add new information, edit the draft or reopen the case to continue.",
  };
}
