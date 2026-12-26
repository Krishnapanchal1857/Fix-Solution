import type {
  AgentEvent,
  CaseLocation,
  CaseState,
  CaseSummary,
  CreateCaseInput,
  Finding,
  PendingQuestion,
} from "./schemas";
import { CATEGORY_BY_ID } from "./taxonomy";
import type { Provenance } from "./constants";

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function deriveTitle(input: Pick<CreateCaseInput, "title" | "description">): string {
  if (input.title && input.title.trim().length > 0) return input.title.trim().slice(0, 120);
  const compact = input.description.replace(/\s+/g, " ").trim();
  return compact.length > 64 ? `${compact.slice(0, 61).trimEnd()}…` : compact;
}

export function buildInitialLocation(input: CreateCaseInput): CaseLocation | null {
  const label = input.locationLabel?.trim();
  if (!label && !input.coordinates) return null;
  if (!input.consents.locationAccess) return null;
  return {
    label: label && label.length > 0 ? label : input.coordinates ? "Pinned location" : "Location",
    coordinates: input.coordinates,
    precision: input.coordinates ? "exact" : "area",
    source: "user",
    consent: true,
  };
}

export function createInitialCaseState(
  input: CreateCaseInput,
  options: { maxSteps?: number; maxPlannerCalls?: number; now?: Date; id?: string } = {},
): CaseState {
  const at = (options.now ?? new Date()).toISOString();
  return {
    schemaVersion: 1,
    id: options.id ?? newId("case"),
    createdAt: at,
    updatedAt: at,
    title: deriveTitle(input),
    description: input.description.trim(),
    language: input.language,
    domain: null,
    status: "DRAFT",
    isDemo: false,
    demoScenarioId: null,
    objective: "Understand the problem, check official sources, and prepare a safe next step.",
    classification: null,
    urgency: null,
    location: buildInitialLocation(input),
    facts: [
      {
        id: newId("fact"),
        statement: input.description.trim(),
        provenance: "USER_PROVIDED",
        userConfirmed: true,
        sourceRef: "description",
        createdAt: at,
      },
    ],
    evidence: [],
    food: null,
    findings: [],
    legalCandidates: [],
    legalRetrievalDone: false,
    legalVerified: false,
    legalMatches: [],
    authorities: [],
    consents: {
      aiProcessing: input.consents.aiProcessing,
      evidenceStorage: input.consents.evidenceStorage,
      locationAccess: input.consents.locationAccess,
      researchModelImprovement: input.consents.researchModelImprovement,
    },
    draft: null,
    pendingApproval: null,
    approvals: [],
    pendingQuestion: null,
    clarifications: [],
    officialChannel: null,
    reference: null,
    followUp: null,
    flags: [],
    budget: {
      steps: 0,
      plannerCalls: 0,
      toolCalls: 0,
      maxSteps: options.maxSteps ?? 20,
      maxPlannerCalls: options.maxPlannerCalls ?? 12,
    },
    summary: null,
    nextAction: null,
    lastRunAt: null,
  };
}

export function hasFlag(state: Pick<CaseState, "flags">, prefix: string): boolean {
  return state.flags.some((flag) => flag === prefix || flag.startsWith(`${prefix}:`));
}

export function getFlag(state: Pick<CaseState, "flags">, prefix: string): string | undefined {
  return state.flags.find((flag) => flag === prefix || flag.startsWith(`${prefix}:`));
}

export function addFlag(state: Pick<CaseState, "flags">, flag: string): void {
  if (!state.flags.includes(flag)) state.flags.push(flag);
}

export function removeFlagPrefix(state: Pick<CaseState, "flags">, prefix: string): void {
  state.flags = state.flags.filter((flag) => flag !== prefix && !flag.startsWith(`${prefix}:`));
}

export function addFinding(
  state: Pick<CaseState, "findings">,
  finding: Omit<Finding, "id" | "createdAt"> & { id?: string; createdAt?: string },
): Finding {
  const existing = finding.id ? state.findings.find((f) => f.id === finding.id) : undefined;
  const next: Finding = {
    id: finding.id ?? newId("find"),
    createdAt: finding.createdAt ?? nowIso(),
    kind: finding.kind,
    title: finding.title,
    detail: finding.detail,
    provenance: finding.provenance,
    sourceRefs: finding.sourceRefs,
    confidence: finding.confidence,
    needsReview: finding.needsReview,
  };
  if (existing) {
    Object.assign(existing, next);
    return existing;
  }
  state.findings.push(next);
  return next;
}

export function addFact(
  state: Pick<CaseState, "facts" | "clarifications">,
  statement: string,
  provenance: Provenance,
  sourceRef: string,
): void {
  const text = statement.trim();
  if (!text) return;
  if (state.facts.some((f) => f.statement === text)) return;
  state.facts.push({
    id: newId("fact"),
    statement: text,
    provenance,
    userConfirmed: provenance === "USER_PROVIDED" || provenance === "USER_CONFIRMED",
    sourceRef,
    createdAt: nowIso(),
  });
}

export function latestClarification(
  state: Pick<CaseState, "clarifications">,
  kind?: PendingQuestion["kind"],
) {
  for (let i = state.clarifications.length - 1; i >= 0; i -= 1) {
    const item = state.clarifications[i];
    if (item && (!kind || item.kind === kind)) return item;
  }
  return undefined;
}

/** Unprocessed evidence-confirmation answer, if one arrived after the last mark. */
export function pendingConfirmationAnswer(state: CaseState) {
  const latest = latestClarification(state, "evidence_confirmation");
  if (!latest) return undefined;
  return state.flags.includes(`label_text_used:${latest.id}`) ? undefined : latest;
}

/** Projection used to decide whether a step changed meaningful case state. */
export function stateSignature(state: CaseState): string {
  const { budget: _budget, updatedAt: _updatedAt, lastRunAt: _lastRunAt, ...rest } = state;
  return JSON.stringify(rest);
}

export function categoryLabel(categoryId: string | null | undefined): string | null {
  if (!categoryId) return null;
  return CATEGORY_BY_ID[categoryId]?.label ?? null;
}

export function summarizeCase(state: CaseState): CaseSummary {
  const snippet = state.description.replace(/\s+/g, " ").trim();
  const sentence = snippet.split(/(?<=[.!?])\s/)[0] ?? snippet;
  return {
    id: state.id,
    title: state.title,
    domain: state.domain,
    category: state.classification?.category ?? null,
    categoryLabel: state.classification?.label ?? null,
    status: state.status,
    urgency: state.urgency?.level ?? null,
    descriptionSnippet: sentence.length > 160 ? `${sentence.slice(0, 157).trimEnd()}…` : sentence,
    createdAt: state.createdAt,
    updatedAt: state.updatedAt,
    isDemo: state.isDemo,
  };
}

/**
 * Status shown to the user. A scheduled follow-up that has come due is surfaced
 * as FOLLOW_UP_DUE without changing the stored case status.
 */
export function displayStatus(state: Pick<CaseState, "status" | "followUp">, now = new Date()): CaseState["status"] {
  if (
    state.status === "USER_REPORTED_SUBMITTED" &&
    state.followUp?.status === "scheduled" &&
    new Date(state.followUp.dueAt).getTime() <= now.getTime()
  ) {
    return "FOLLOW_UP_DUE";
  }
  return state.status;
}

export function eventFor(
  state: Pick<CaseState, "id">,
  seq: number,
  event: Omit<AgentEvent, "id" | "caseId" | "seq" | "at"> & { id?: string; at?: string },
): AgentEvent {
  return {
    id: event.id ?? newId("evt"),
    caseId: state.id,
    seq,
    at: event.at ?? nowIso(),
    step: event.step,
    phase: event.phase,
    type: event.type,
    tool: event.tool,
    title: event.title,
    summary: event.summary,
    reason: event.reason,
    args: event.args,
    observation: event.observation,
    output: event.output,
    provenance: event.provenance,
    status: event.status,
    durationMs: event.durationMs,
    errorCode: event.errorCode,
  };
}
