import type { Planner } from "@/agent/types";
import type { PerceptionProvider } from "@/ai/perception";
import { runAgent, type RunResult } from "@/agent/orchestrator";
import type {
  AgentEvent,
  ApprovalRecord,
  CaseRecord,
  CaseState,
  CaseSummary,
  ConsentRecord,
  CreateCaseInput,
  EvidenceItem,
  StatusActionInput,
} from "@/domain/schemas";
import { caseStateSchema } from "@/domain/schemas";
import { NOTICE_VERSION } from "@/domain/constants";
import {
  createInitialCaseState,
  eventFor,
  hasFlag,
  newId,
  summarizeCase,
} from "@/domain/state";
import { plannerAvailable, type AppConfig } from "./config";
import { getStore } from "./db";
import { getEvidenceStorage, storageKeyFor } from "./evidence-storage";
import { buildFollowUpIcs } from "./ics";
import { HttpError, type NdjsonSend } from "./http";
import {
  applyApproval,
  applyDraftEdit,
  applyRespond,
  applyStatusAction,
} from "./case-actions";
import type { CaseStore } from "./store";
import { processUpload, sanitizeFileName } from "./uploads";

/* ── Per-case run lock (prevents concurrent runs / double side effects) ──── */

const lockRef = globalThis as unknown as { __fixsolutionCaseLocks?: Set<string> };
function locks(): Set<string> {
  if (!lockRef.__fixsolutionCaseLocks) lockRef.__fixsolutionCaseLocks = new Set();
  return lockRef.__fixsolutionCaseLocks;
}

export function tryLockCase(caseId: string): (() => void) | null {
  const set = locks();
  if (set.has(caseId)) return null;
  set.add(caseId);
  return () => {
    set.delete(caseId);
  };
}

export function resetCaseLocksForTests(): void {
  locks().clear();
}

export function isCaseRunning(caseId: string): boolean {
  return locks().has(caseId);
}

/* ── Runnability rules ───────────────────────────────────────────────────── */

export function checkRunnable(state: CaseState): { ok: true } | { ok: false; reason: string } {
  if (state.status === "REFERRED_TO_EMERGENCY" || hasFlag(state, "emergency_exit")) {
    return {
      ok: false,
      reason:
        "Emergency guidance is active for this case. This investigation will not continue while immediate danger is indicated.",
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
      reason:
        "The step budget for this case is exhausted. Review the findings and sources so far, or start a new investigation with more detail.",
    };
  }
  const active: CaseState["status"][] = [
    "DRAFT",
    "PAUSED",
    "INVESTIGATING",
    "NEEDS_INFORMATION",
    "AWAITING_USER_APPROVAL",
  ];
  if (active.includes(state.status)) return { ok: true };
  if (hasFlag(state, "needs_reclassify")) return { ok: true };
  if (
    state.draft &&
    !state.flags.includes(`draft_verification_attempted:${state.draft.id}:${state.draft.version}`)
  ) {
    return { ok: true };
  }
  return {
    ok: false,
    reason:
      "This case has no pending investigation step. Add new information, edit the draft or reopen the case to continue.",
  };
}

/* ── Service ─────────────────────────────────────────────────────────────── */

export interface ActionPrep {
  state: CaseState;
  events: AgentEvent[];
}

export interface CreateCaseResult {
  state: CaseState;
  record: CaseRecord;
}

export class CaseService {
  constructor(
    private readonly config: AppConfig,
    private readonly store: CaseStore,
    private readonly storage = getEvidenceStorage(config),
    private readonly now: () => Date = () => new Date(),
  ) {}

  private iso(): string {
    return this.now().toISOString();
  }

  /* Cases */

  async createCase(sid: string, input: CreateCaseInput): Promise<CaseRecord> {
    if (!input.consents.aiProcessing) {
      throw new HttpError(
        400,
        "Consent to AI processing is required before an investigation can be created. No evidence storage, location access or research use is bundled with it.",
        "ai_consent_required",
      );
    }
    const state = createInitialCaseState(input, {
      maxSteps: this.config.maxAgentSteps,
      maxPlannerCalls: this.config.maxPlannerCalls,
      now: this.now(),
    });
    const parsed = caseStateSchema.parse(state);
    const at = this.iso();
    const consents: ConsentRecord[] = [
      { purpose: "ai_processing", granted: true, noticeVersion: NOTICE_VERSION, recordedAt: at },
      { purpose: "evidence_storage", granted: input.consents.evidenceStorage, noticeVersion: NOTICE_VERSION, recordedAt: at },
      { purpose: "location_access", granted: input.consents.locationAccess, noticeVersion: NOTICE_VERSION, recordedAt: at },
      { purpose: "research_model_improvement", granted: input.consents.researchModelImprovement, noticeVersion: NOTICE_VERSION, recordedAt: at },
    ];
    await this.store.createCase(sid, parsed, consents);
    await this.store.recordAudit({
      actorRef: sid,
      action: "case.created",
      targetType: "case",
      targetRef: parsed.id,
      metadata: { consentPurposes: consents.filter((c) => c.granted).map((c) => c.purpose) },
    });
    return { state: parsed, events: [] };
  }

  async listCases(sid: string): Promise<CaseSummary[]> {
    const cases = await this.store.listCases(sid);
    return cases.map((c) => (c.domain === null ? { ...c, domain: null } : c));
  }

  async getCase(sid: string, caseId: string): Promise<CaseRecord> {
    const record = await this.store.getCase(sid, caseId);
    if (!record) throw new HttpError(404, "Case not found.", "case_not_found");
    return record;
  }

  async deleteCase(sid: string, caseId: string): Promise<void> {
    const record = await this.store.getCase(sid, caseId);
    if (!record) throw new HttpError(404, "Case not found.", "case_not_found");
    const deleted = await this.store.deleteCase(sid, caseId);
    if (!deleted) throw new HttpError(404, "Case not found.", "case_not_found");
    await this.storage.deleteCase(caseId);
    // Remove uploaded evidence files too (guards against folders created before state existed).
    for (const item of record.state.evidence) {
      if (!item.previewDataUrl) await this.storage.delete(storageKeyFor(caseId, item.id));
    }
    await this.store.recordAudit({
      actorRef: sid,
      action: "case.deleted",
      targetType: "case",
      targetRef: caseId,
      metadata: { evidenceCount: record.state.evidence.length },
    });
  }

  /* Agent execution */

  private async executeRun(
    sid: string,
    caseId: string,
    options: {
      planner?: Planner;
      perception?: PerceptionProvider | null;
      onEvent?: (event: AgentEvent) => void;
      toolRetryBaseMs?: number;
    } = {},
  ): Promise<RunResult> {
    const release = tryLockCase(caseId);
    if (!release) {
      throw new HttpError(409, "This case is already running. Wait for the current run to finish.", "case_busy");
    }
    try {
      const record = await this.getCase(sid, caseId);
      let seq = record.events.length;
      const nextSeq = () => {
        seq += 1;
        return seq;
      };
      const usesGemini = options.planner ? options.planner.name === "gemini" : plannerAvailable(this.config);
      const runId = await this.store.createRun(sid, caseId, {
        planner: options.planner?.name ?? (usesGemini ? "gemini" : "local"),
        model: usesGemini ? this.config.plannerModel : null,
      });
      let result: RunResult;
      try {
        result = await runAgent({
          state: record.state,
          config: this.config,
          planner: options.planner ?? null,
          perception: options.perception ?? null,
          loadEvidence: async (item) => this.storage.get(storageKeyFor(caseId, item.id)),
          relatedCases: (await this.store.listCases(sid)).filter((c) => c.id !== caseId),
          now: this.now,
          nextSeq,
          toolRetryBaseMs: options.toolRetryBaseMs,
          emit: async (event) => {
            await this.store.appendEvent(sid, caseId, event);
            options.onEvent?.(event);
          },
          persist: async (state) => {
            await this.store.saveState(sid, state);
          },
          recordReviewItem: async (item) => {
            try {
              await this.store.createReviewItem({
                caseId: item.caseId,
                source: item.source,
                inputText: item.inputText,
                predictedLabel: item.predictedLabel,
                confidence: item.confidence,
                modelVersion: item.modelVersion,
              });
            } catch {
              /* review queue is best-effort and never blocks the run */
            }
          },
        });
      } catch (error) {
        await this.store
          .finishRun(runId, {
            status: "failed",
            stepCount: record.state.budget.steps,
            plannerCalls: 0,
            toolCalls: 0,
            errorCode: "run_exception",
          })
          .catch(() => undefined);
        throw error;
      }
      await this.store
        .finishRun(runId, {
          status: result.outcome,
          stepCount: result.state.budget.steps,
          plannerCalls: result.state.budget.plannerCalls,
          toolCalls: result.state.budget.toolCalls,
          errorCode: result.outcome === "failed" ? "run_failed" : undefined,
        })
        .catch(() => undefined);
      await this.store
        .recordAudit({
          actorRef: sid,
          action: "agent.run",
          targetType: "case",
          targetRef: caseId,
          metadata: {
            outcome: result.outcome,
            planner: result.planner,
            events: result.events.length,
            steps: result.state.budget.steps,
          },
        })
        .catch(() => undefined);
      return result;
    } finally {
      release();
    }
  }

  /**
   * Streams the agent run for a case whose pending action was already saved.
   * Callers must validate ownership/runnability before calling for HTTP-level errors.
   */
  async streamRun(sid: string, caseId: string, send: NdjsonSend, preEmitted: AgentEvent[] = []): Promise<void> {
    for (const event of preEmitted) send({ type: "event", event });
    const result = await this.executeRun(sid, caseId, {
      onEvent: (event) => send({ type: "event", event }),
    });
    send({
      type: "state",
      state: result.state,
      outcome: result.outcome,
      planner: result.planner,
    });
  }

  /* Respond to a pending question */

  async prepareRespond(sid: string, caseId: string, answer: string): Promise<ActionPrep> {
    const record = await this.getCase(sid, caseId);
    const before = record.state;
    const updated = applyRespond(before, { answer }, this.now());
    await this.store.saveState(sid, updated);
    if (!before.consents.locationAccess && updated.consents.locationAccess) {
      await this.store.recordConsent(sid, caseId, {
        purpose: "location_access",
        granted: true,
        noticeVersion: NOTICE_VERSION,
        recordedAt: this.iso(),
      });
    }
    const answerEvent = eventFor(updated, record.events.length + 1, {
      phase: "system",
      type: "branch.note",
      title:
        before.pendingQuestion?.kind === "location"
          ? "You supplied a location"
          : before.pendingQuestion?.kind === "clarification"
            ? "You answered the clarifying question"
            : "You supplied or confirmed text",
      summary: `Your answer: “${updated.clarifications[updated.clarifications.length - 1]!.answer.slice(0, 220)}”. The investigation continues with your answer recorded.`,
      output: { kind: before.pendingQuestion?.kind ?? "unknown", provenance: "USER_CONFIRMED" },
      provenance: "USER_CONFIRMED",
      status: "info",
    });
    await this.store.appendEvent(sid, caseId, answerEvent);
    await this.store.recordAudit({
      actorRef: sid,
      action: "case.answered",
      targetType: "case",
      targetRef: caseId,
      metadata: { kind: before.pendingQuestion?.kind ?? "unknown" },
    });
    return { state: updated, events: [answerEvent] };
  }

  /* Approval decision */

  async prepareApproval(
    sid: string,
    caseId: string,
    input: { decision: "approve" | "reject"; note?: string },
  ): Promise<ActionPrep & { approval: ApprovalRecord }> {
    const record = await this.getCase(sid, caseId);
    const pending = record.state.pendingApproval;
    if (!pending) throw new HttpError(409, "There is no approval request waiting for a decision.", "no_pending_approval");
    const { state: updated, record: approval } = applyApproval(record.state, input, this.now());
    const seq = record.events.length + 1;
    const event = eventFor(updated, seq, {
      phase: "system",
      type: "approval.recorded",
      title:
        approval.decision === "approved"
          ? `You approved opening ${pending.channelName} in a new tab`
          : `You rejected opening ${pending.channelName}`,
      summary:
        approval.decision === "approved"
          ? `You approved the exact handoff payload for draft version ${pending.draftVersion}. Nothing has been submitted; the next step only prepares the official link and copy-ready draft.`
          : `You rejected the handoff request for draft version ${pending.draftVersion}. Nothing was handed off or submitted.`,
      output: {
        decision: approval.decision,
        payloadHashPrefix: approval.payloadHash.slice(0, 12),
        draftVersion: pending.draftVersion,
        channel: pending.channelName,
        ...(approval.note ? { note: approval.note.slice(0, 200) } : {}),
      },
      provenance: "USER_CONFIRMED",
      status: "info",
    });
    await this.store.saveState(sid, updated);
    await this.store.recordApproval(sid, caseId, {
      id: approval.id,
      action: approval.action,
      payloadHash: approval.payloadHash,
      decision: approval.decision,
      note: approval.note,
      decidedAt: approval.decidedAt,
    });
    await this.store.appendEvent(sid, caseId, event);
    await this.store.recordAudit({
      actorRef: sid,
      action: "approval.decided",
      targetType: "case",
      targetRef: caseId,
      metadata: { decision: approval.decision, payloadHashPrefix: approval.payloadHash.slice(0, 12) },
    });
    return { state: updated, events: [event], approval };
  }

  /* Draft editing */

  async prepareDraftEdit(sid: string, caseId: string, body: string): Promise<ActionPrep> {
    const record = await this.getCase(sid, caseId);
    const updated = applyDraftEdit(record.state, { body }, this.now());
    const draft = updated.draft!;
    const blocking = draft.verification.issues.filter((i) => i.severity === "blocking").length;
    const event = eventFor(updated, record.events.length + 1, {
      phase: "system",
      type: "branch.note",
      tool: "verify_draft",
      title: "Draft edited and re-verified",
      summary: draft.verification.passed
        ? `Draft version ${draft.version} was saved. All ${draft.verification.claimCount} claim-bearing sentences passed verification; any earlier approval was cleared.`
        : `Draft version ${draft.version} was saved, but verification found ${blocking} blocking issue(s). Approval stays blocked until they are fixed.`,
      output: {
        draftId: draft.id,
        version: draft.version,
        passed: draft.verification.passed,
        blockingIssues: blocking,
      },
      provenance: "USER_PROVIDED",
      status: draft.verification.passed ? "info" : "blocked",
    });
    await this.store.saveState(sid, updated);
    await this.store.appendEvent(sid, caseId, event);
    await this.store.recordAudit({
      actorRef: sid,
      action: "draft.edited",
      targetType: "case",
      targetRef: caseId,
      metadata: { version: draft.version, passed: draft.verification.passed },
    });
    return { state: updated, events: [event] };
  }

  /* Status, reference and follow-up actions */

  async applyStatus(sid: string, caseId: string, input: StatusActionInput): Promise<ActionPrep> {
    const record = await this.getCase(sid, caseId);
    const { state: updated, events: pendingEvents } = applyStatusAction(record.state, input, this.now());
    let seq = record.events.length;
    const events: AgentEvent[] = [];
    for (const pending of pendingEvents) {
      seq += 1;
      events.push(
        eventFor(updated, seq, {
          phase: "system",
          type: pending.type,
          title: pending.title,
          summary: pending.summary,
          output: pending.output,
          provenance: "USER_PROVIDED",
          status: "info",
        }),
      );
    }
    await this.store.saveState(sid, updated);
    for (const event of events) await this.store.appendEvent(sid, caseId, event);
    await this.store.recordAudit({
      actorRef: sid,
      action: `status.${input.action}`,
      targetType: "case",
      targetRef: caseId,
      metadata: { status: updated.status },
    });
    return { state: updated, events };
  }

  async followUpIcs(sid: string, caseId: string): Promise<{ ics: string; fileName: string }> {
    const record = await this.getCase(sid, caseId);
    const ics = buildFollowUpIcs(record.state, this.now());
    if (!ics) throw new HttpError(404, "There is no scheduled follow-up for this case.", "no_follow_up");
    return { ics, fileName: `${caseId}-follow-up.ics` };
  }

  /* Evidence */

  async addEvidence(
    sid: string,
    caseId: string,
    params: { fileName: string; role: "photo" | "label" | "document"; consent: boolean; bytes: Uint8Array },
  ): Promise<{ state: CaseState; evidence: EvidenceItem }> {
    const record = await this.getCase(sid, caseId);
    const state = record.state;
    if (record.events.length > 0) {
      throw new HttpError(
        409,
        "Attachments can only be added before the investigation starts. Start a new investigation to attach more evidence.",
        "evidence_locked",
      );
    }
    if (!params.consent) {
      throw new HttpError(
        400,
        "Consent to store this attachment is required before uploading. It is separate from the other consents.",
        "evidence_consent_required",
      );
    }
    const processed = await processUpload({
      fileName: params.fileName,
      bytes: params.bytes,
      role: params.role,
    });
    const now = this.now();
    const item: EvidenceItem = {
      id: newId("ev"),
      kind: processed.kind,
      role: params.role,
      fileName: processed.originalName,
      mimeType: processed.mimeType,
      sizeBytes: processed.bytes.byteLength,
      sha256: processed.sha256,
      consent: true,
      retentionExpiresAt: new Date(now.getTime() + this.config.evidenceRetentionDays * 86400000).toISOString(),
      createdAt: now.toISOString(),
      status: "uploaded",
    };
    const storageKey = await this.storage.put(caseId, item.id, processed.bytes);
    try {
      await this.store.recordEvidence(sid, caseId, item, storageKey, processed.metadataStripped);
    } catch (error) {
      await this.storage.delete(storageKey).catch(() => undefined);
      throw error;
    }
    const next = structuredClone(state);
    next.evidence.push(item);
    if (!next.consents.evidenceStorage) {
      next.consents.evidenceStorage = true;
      await this.store.recordConsent(sid, caseId, {
        purpose: "evidence_storage",
        granted: true,
        noticeVersion: NOTICE_VERSION,
        recordedAt: now.toISOString(),
      });
    }
    next.updatedAt = now.toISOString();
    await this.store.saveState(sid, next);
    await this.store.recordAudit({
      actorRef: sid,
      action: "evidence.added",
      targetType: "case",
      targetRef: caseId,
      metadata: { evidenceId: item.id, kind: item.kind, role: item.role, sizeBytes: item.sizeBytes },
    });
    return { state: next, evidence: item };
  }

  async getEvidenceFile(
    sid: string,
    caseId: string,
    evidenceId: string,
  ): Promise<{ bytes: Uint8Array; item: EvidenceItem }> {
    const record = await this.getCase(sid, caseId);
    const item = record.state.evidence.find((e) => e.id === evidenceId);
    if (!item || item.previewDataUrl) {
      throw new HttpError(404, "Evidence file not found.", "evidence_not_found");
    }
    const bytes = await this.storage.get(storageKeyFor(caseId, item.id));
    if (!bytes) throw new HttpError(404, "The stored evidence file is no longer available.", "evidence_missing");
    return { bytes, item };
  }

  /* Session profile */

  async updateDisplayName(sid: string, displayName: string | null): Promise<void> {
    const cleaned = displayName?.trim() ? displayName.trim().slice(0, 60) : null;
    await this.store.updateUser(sid, { name: cleaned ?? "Guest" });
  }

  /** Sweep helper used by tests: compute current summaries. */
  static summaryOf(state: CaseState): CaseSummary {
    return summarizeCase(state);
  }
}

export async function getCaseService(): Promise<CaseService> {
  const config = (await import("./config")).getConfig();
  const store = await getStore(config);
  return new CaseService(config, store, getEvidenceStorage(config));
}

export function safeFileName(name: string): string {
  return sanitizeFileName(name, "attachment");
}
