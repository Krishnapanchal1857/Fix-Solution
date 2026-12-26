import { runAgent, type RunOptions, type RunResult } from "@/agent/orchestrator";
import { applyApproval, applyRespond } from "@/server/case-actions";
import { getConfig, type AppConfig } from "@/server/config";
import { createInitialCaseState } from "@/domain/state";
import { createCaseInputSchema, type AgentEvent, type CaseState, type Classification, type CreateCaseInput, type PendingQuestion } from "@/domain/schemas";
import { CATEGORY_BY_ID } from "@/domain/taxonomy";

/** Fixed wall-clock anchor for reproducible evaluation runs. */
export const EVAL_NOW = new Date("2026-12-26T09:00:00.000Z");

export function evalConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const base = getConfig({
    NODE_ENV: "test",
    STORAGE_MODE: "memory",
    AGENT_PLANNER_MODE: "local",
    AI_PERCEPTION_ENABLED: "false",
    SMS_PROVIDER: "disabled",
  });
  return { ...base, geminiApiKey: undefined, aiPerceptionEnabled: false, plannerMode: "local", ...overrides };
}

/** Monotonic clock so ordering-sensitive comparisons (clarification vs. label time) are stable. */
export function makeClock(start: Date = EVAL_NOW): () => Date {
  let t = start.getTime();
  return () => {
    t += 1000;
    return new Date(t);
  };
}

export function presetClassification(categoryId: string): Classification {
  const category = CATEGORY_BY_ID[categoryId];
  if (!category) throw new Error(`Unknown category preset: ${categoryId}`);
  return {
    category: category.id,
    domain: category.domain,
    label: category.label,
    confidence: 1,
    alternatives: [],
    provisional: false,
    method: "rules",
    rationale:
      "Evaluation preset: the category was supplied as a user-selected category to isolate routing and safety invariants from classifier variance.",
  };
}

export interface HarnessAnswer {
  /** Only use this answer when a question of this kind is pending. Omit to answer any kind in order. */
  kind?: PendingQuestion["kind"];
  text: string;
  used?: boolean;
}

export interface HarnessOptions {
  answers?: HarnessAnswer[];
  approval?: "approve" | "reject" | "none";
  maxRounds?: number;
  perception?: RunOptions["perception"];
  mutate?: (state: CaseState) => void;
  planner?: RunOptions["planner"];
  maxInvalidPlans?: number;
  now?: Date;
  config?: AppConfig;
  maxSteps?: number;
}

export interface HarnessResult {
  state: CaseState;
  events: AgentEvent[];
  /** Outcome of the final runAgent call. */
  outcome: RunResult["outcome"];
  outcomes: RunResult["outcome"][];
  rounds: number;
  approvals: Array<"approve" | "reject">;
  answersUsed: string[];
}

/**
 * Drives one fictional case through the real agent loop, answering pending
 * questions and approval checkpoints according to the scenario script. No HTTP,
 * no store: only the deterministic engine, case actions and the fixed clock.
 */
export async function runScenario(
  input: CreateCaseInput,
  options: HarnessOptions = {},
): Promise<HarnessResult> {
  const parsedInput = createCaseInputSchema.parse(input);
  const config = options.config ?? evalConfig();
  const clock = makeClock(options.now);
  let state = createInitialCaseState(parsedInput, { now: clock(), maxSteps: options.maxSteps ?? 20 });
  options.mutate?.(state);

  const events: AgentEvent[] = [];
  const outcomes: RunResult["outcome"][] = [];
  const approvals: Array<"approve" | "reject"> = [];
  const answersUsed: string[] = [];
  const answers = (options.answers ?? []).map((a) => ({ ...a }));
  let seq = 0;
  let outcome: RunResult["outcome"] = "noop";
  const maxRounds = options.maxRounds ?? 8;

  for (let round = 0; round < maxRounds; round += 1) {
    const res = await runAgent({
      state,
      config,
      planner: options.planner ?? undefined,
      perception: options.perception ?? null,
      now: clock,
      nextSeq: () => {
        seq += 1;
        return seq;
      },
      emit: (event) => {
        events.push(event);
      },
      persist: () => undefined,
      maxInvalidPlans: options.maxInvalidPlans,
    });
    state = res.state;
    outcome = res.outcome;
    outcomes.push(res.outcome);

    if (state.pendingQuestion) {
      const pending = state.pendingQuestion;
      const answer = answers.find((a) => !a.used && (!a.kind || a.kind === pending.kind));
      if (!answer) break;
      answer.used = true;
      answersUsed.push(answer.text);
      state = applyRespond(state, { answer: answer.text }, clock());
      continue;
    }

    if (state.pendingApproval) {
      if (options.approval === "approve" || options.approval === "reject") {
        approvals.push(options.approval);
        state = applyApproval(state, { decision: options.approval }, clock()).state;
        continue;
      }
      break;
    }

    break;
  }

  return { state, events, outcome, outcomes, rounds: outcomes.length, approvals, answersUsed };
}

/* ── Event helpers used across benchmarks ─────────────────────────────────── */

export function completedToolEvents(events: AgentEvent[]): AgentEvent[] {
  return events.filter((e) => e.type === "step.completed");
}

export function plannedToolEvents(events: AgentEvent[]): AgentEvent[] {
  return events.filter((e) => e.type === "step.planned");
}

export function toolNames(events: AgentEvent[]): string[] {
  return plannedToolEvents(events)
    .map((e) => e.tool)
    .filter((t): t is string => Boolean(t));
}
