import type { z } from "zod";
import type { CaseState, EventStatus, EvidenceItem, CaseSummary } from "@/domain/schemas";
import type { AppConfig } from "@/server/config";
import type { PerceptionProvider } from "@/ai/perception";

export interface ToolContext {
  config: AppConfig;
  now: () => Date;
  /** Provider for the current run, or null when image/label perception is unavailable. */
  perception: PerceptionProvider | null;
  /** Read decrypted/owned evidence bytes. Returns null when the object is gone. */
  loadEvidence: (evidence: EvidenceItem) => Promise<Uint8Array | null>;
  /** Recent summaries from the same session, used only for optional duplicate checks. */
  relatedCases?: CaseSummary[];
  /** Optional review queue hook; never used for automatic training. */
  recordReviewItem?: (item: {
    caseId: string;
    source: "classification" | "evidence" | "planner";
    inputText: string;
    predictedLabel: string;
    confidence: number;
    modelVersion: string;
  }) => Promise<void> | void;
}

export interface ToolOutcome<TData = unknown> {
  observation: string;
  output: Record<string, unknown>;
  data?: TData;
  status?: EventStatus;
  /** Provenance attached to the step.completed event, when useful. */
  provenance?: "USER_PROVIDED" | "MODEL_INFERRED" | "OCR_EXTRACTED" | "OFFICIAL_SOURCE_VERIFIED" | "HUMAN_REVIEWED" | "USER_CONFIRMED" | "AGENCY_CONFIRMED";
}

export interface ToolReduction {
  /** Stop the loop and let the run finish (needs user, approval, handoff, analysis complete). */
  stop?: boolean;
  /** Terminal pause reason for events. */
  stopEvent?: "run.paused" | "run.completed";
  stopStatus?: EventStatus;
  /** Emergency detected inside a tool; orchestrator will emit emergency.detected. */
  emergency?: boolean;
}

export interface ToolSpec {
  name: string;
  title: string;
  description: string;
  /** JSON-schema-like hint for the planner catalogue (derived from Zod at validation time). */
  argsHint: string;
  schema: z.ZodType;
  timeoutMs: number;
  maxRetries: number;
  /** Returns a human-readable reason when the tool must not run in this state. */
  guard?: (state: CaseState, args: unknown, ctx: ToolContext) => string | null;
  execute: (args: unknown, ctx: ToolContext, state: CaseState) => Promise<ToolOutcome>;
  reduce: (draft: CaseState, args: unknown, outcome: ToolOutcome, ctx: ToolContext) => ToolReduction;
}

export interface PlanProposal {
  tool: string;
  args: Record<string, unknown>;
  reason: string;
}

export interface PlanInput {
  state: CaseState;
  tools: Array<{ name: string; title: string; description: string; argsHint: string }>;
  /** Feedback from rejected proposals on the previous attempt(s) in this step. */
  corrections: string[];
  recentEvents: Array<{ step: number | null; tool?: string; type: string; summary: string; status: string }>;
}

export interface Planner {
  name: "local" | "gemini";
  plan(input: PlanInput): Promise<PlanProposal>;
}

export class PlannerProviderError extends Error {
  readonly transient: boolean;
  constructor(message: string, transient = false) {
    super(message);
    this.name = "PlannerProviderError";
    this.transient = transient;
  }
}

export class ToolTransientError extends Error {
  readonly transient = true;
  constructor(message: string) {
    super(message);
    this.name = "ToolTransientError";
  }
}
