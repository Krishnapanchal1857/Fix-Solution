import { plannerAvailable, type AppConfig } from "@/server/config";
import { createGeminiClient } from "@/ai/gemini";
import type {
  AgentEvent,
  CaseState,
  CaseSummary,
  EvidenceItem,
} from "@/domain/schemas";
import { caseStateSchema } from "@/domain/schemas";
import { eventFor, hasFlag, stateSignature } from "@/domain/state";
import { createDefaultRegistry, type ToolRegistry } from "./registry";
import { LocalPlanner, runEmergencyPreflight } from "./tools";
import { GeminiPlanner } from "./planner-gemini";
import {
  PlannerProviderError,
  ToolTransientError,
  type PlanProposal,
  type Planner,
  type ToolContext,
  type ToolOutcome,
  type ToolReduction,
  type ToolSpec,
} from "./types";

export type RunOutcome = "completed" | "paused" | "failed" | "emergency" | "noop";

export interface RunOptions {
  state: CaseState;
  config: AppConfig;
  registry?: ToolRegistry;
  /** Explicit planner override for tests/demos. When omitted the planner is resolved from config. */
  planner?: Planner | null;
  perception?: ToolContext["perception"];
  loadEvidence?: ToolContext["loadEvidence"];
  relatedCases?: CaseSummary[];
  now?: () => Date;
  /** Monotonic event sequence source for the case. */
  nextSeq: () => number;
  emit: (event: AgentEvent) => Promise<void> | void;
  persist: (state: CaseState) => Promise<void> | void;
  recordReviewItem?: ToolContext["recordReviewItem"];
  /** Retries for a plan rejected by server validation/guards before the run pauses. */
  maxInvalidPlans?: number;
  /** Base backoff for transient tool failures (tests use a small value). */
  toolRetryBaseMs?: number;
}

export interface RunResult {
  state: CaseState;
  events: AgentEvent[];
  outcome: RunOutcome;
  /** Which planner actually produced the steps in this run. */
  planner: "local" | "gemini";
}

const DEFAULT_REVIEW_FIELDS = {
  maxAttempts: 3,
};

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function isTransient(error: unknown): boolean {
  return (
    error instanceof ToolTransientError ||
    (typeof error === "object" && error !== null && (error as { transient?: unknown }).transient === true)
  );
}

class ToolTimeoutError extends Error {
  constructor(tool: string, timeoutMs: number) {
    super(`Tool ${tool} exceeded its ${timeoutMs} ms timeout.`);
    this.name = "ToolTimeoutError";
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, tool: string): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new ToolTimeoutError(tool, timeoutMs));
    }, timeoutMs);
    if (typeof timer === "object" && timer !== null && "unref" in timer) {
      (timer as { unref: () => void }).unref();
    }
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer === "object" && timer !== null && "unref" in timer) {
      (timer as { unref: () => void }).unref();
    }
  });
}

function stableArgsKey(tool: string, args: unknown): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => [k, canonical(v)]),
      );
    }
    return value;
  };
  return `${tool}:${JSON.stringify(canonical(args ?? {}))}`;
}

function describeFailure(error: unknown): string {
  if (error instanceof ToolTimeoutError) return `${error.message} It was stopped and did not finish.`;
  return `The tool failed: ${errorMessage(error).slice(0, 180)}`;
}

function endTitle(stopStatus: RunResult["outcome"] | string | undefined, tool: string): string {
  if (stopStatus === "emergency") return "Emergency guidance shown";
  if (stopStatus === "needs_user") {
    return tool === "request_approval" ? "Approval needed before any handoff" : "Waiting for your answer";
  }
  return "Investigation run completed";
}

function outcomeFromStop(stopEvent: string | undefined, stopStatus: string | undefined): RunOutcome {
  if (stopStatus === "emergency") return "emergency";
  if (stopEvent === "run.completed" && stopStatus === "done") return "completed";
  return "paused";
}

/**
 * Runs the agent loop over a working copy of case state:
 * emergency preflight → plan → server validation + guard → execute → reduce → persist → repeat.
 * Tools never see the persisted state; a step is only committed when its reduced state
 * validates against the CaseState schema.
 */
export async function runAgent(options: RunOptions): Promise<RunResult> {
  const now = options.now ?? (() => new Date());
  const config = options.config;
  const registry = options.registry ?? createDefaultRegistry();
  const events: AgentEvent[] = [];
  const initial = structuredClone(options.state);
  let working: CaseState = structuredClone(options.state);
  let outcome: RunOutcome = "paused";
  let plannerUsed: "local" | "gemini" = "local";

  const emit = async (
    partial: Omit<Parameters<typeof eventFor>[2], "id" | "at"> & { at?: string },
  ): Promise<AgentEvent> => {
    const event = eventFor(working, options.nextSeq(), partial);
    events.push(event);
    await options.emit(event);
    return event;
  };

  const persist = async (state: CaseState): Promise<void> => {
    state.updatedAt = now().toISOString();
    await options.persist(state);
  };

  const loadEvidence = options.loadEvidence ?? (async () => null);
  const toolContext: ToolContext = {
    config,
    now,
    perception: options.perception ?? null,
    loadEvidence,
    relatedCases: options.relatedCases,
    recordReviewItem: options.recordReviewItem,
  };

  // Resolve the planner. Gemini is only selected when explicitly configured AND a key exists.
  let activePlanner: Planner;
  let fallbackAtStart: string | null = null;
  if (options.planner) {
    activePlanner = options.planner;
  } else if (plannerAvailable(config)) {
    activePlanner = new GeminiPlanner(createGeminiClient(config.geminiApiKey!), config.plannerModel);
  } else {
    activePlanner = new LocalPlanner();
    if (config.plannerMode === "gemini") {
      fallbackAtStart =
        "Gemini planning was requested (AGENT_PLANNER_MODE=gemini) but GEMINI_API_KEY is not configured, so the deterministic local policy planned this run.";
    }
  }
  plannerUsed = activePlanner.name;
  const startedInEmergency =
    initial.status === "REFERRED_TO_EMERGENCY" || hasFlag(initial, "emergency_exit");

  const startedAt = now().toISOString();
  working.lastRunAt = startedAt;
  if (!startedInEmergency) working.status = "INVESTIGATING";
  working.updatedAt = startedAt;

  await emit({
    phase: "system",
    type: "run.started",
    title: "Investigation run started",
    summary:
      "Run started — deterministic emergency signals are checked before any planning.",
    status: "info",
  });
  await persist(working);

  if (fallbackAtStart) {
    await emit({
      phase: "system",
      type: "planner.fallback",
      title: "Planner fallback at start",
      summary: fallbackAtStart,
      status: "info",
      output: { requested: "gemini", used: "local", reason: "missing_api_key" },
    });
  }

  // ── Emergency gate: deterministic, before any planner call or perception ──
  if (startedInEmergency) {
    const summary =
      "Emergency guidance remains in effect for this case. No AI planning or analysis was run.";
    working.summary = working.summary ?? summary;
    working.nextAction =
      working.nextAction ??
      "Call 112 now if you are in danger (Women Helpline: 181). FixSolution is not an emergency responder.";
    working.updatedAt = now().toISOString();
    await persist(working);
    await emit({
      phase: "system",
      type: "run.completed",
      title: "Emergency guidance shown",
      summary,
      status: "emergency",
    });
    return { state: working, events, outcome: "emergency", planner: plannerUsed };
  }

  const preflight = runEmergencyPreflight(working, now());
  if (preflight.triggered && preflight.event) {
    working = caseStateSchema.parse(preflight.state);
    await persist(working);
    await emit({
      phase: "system",
      type: "emergency.detected",
      title: preflight.event.title,
      summary: preflight.event.summary,
      output: preflight.event.output,
      status: "emergency",
    });
    await emit({
      phase: "system",
      type: "run.completed",
      title: "Emergency guidance shown",
      summary:
        "Emergency guidance took priority. No planner was called and no AI analysis was run on this run.",
      status: "emergency",
    });
    return { state: working, events, outcome: "emergency", planner: plannerUsed };
  }

  // ── Main loop ────────────────────────────────────────────────────────────
  const loopCounts = new Map<string, number>();
  const maxInvalidPlans = Math.max(1, options.maxInvalidPlans ?? DEFAULT_REVIEW_FIELDS.maxAttempts);
  const retryBaseMs = options.toolRetryBaseMs ?? 150;
  let noProgressCount = 0;
  let finished = false;

  try {
    while (!finished) {
      const budget = working.budget;
      if (budget.steps >= budget.maxSteps) {
        working.status = "PAUSED";
        working.nextAction =
          "The step budget for this case is exhausted. Review the findings and sources so far, or start a new investigation with more specific details.";
        await emit({
          phase: "system",
          type: "budget.exhausted",
          title: "Step budget reached",
          summary: `The run used its ${budget.maxSteps} step budget and paused with all findings preserved. No further tools were called.`,
          output: { steps: budget.steps, maxSteps: budget.maxSteps },
          status: "blocked",
        });
        await emit({
          phase: "system",
          type: "run.paused",
          title: "Investigation paused — step budget reached",
          summary: "The investigation paused at the configured step budget. State is preserved.",
          status: "blocked",
        });
        await persist(working);
        outcome = "paused";
        break;
      }

      // Planner budget for the optional LLM planner: stop calling it and continue locally.
      if (activePlanner.name === "gemini" && budget.plannerCalls >= budget.maxPlannerCalls) {
        activePlanner = new LocalPlanner();
        await emit({
          phase: "system",
          type: "budget.exhausted",
          title: "Planner call budget reached",
          summary: `The Gemini planner reached its ${budget.maxPlannerCalls}-call budget for this case. The deterministic local policy plans the remaining steps; this switch is recorded in the trace.`,
          output: { scope: "plannerCalls", plannerCalls: budget.plannerCalls, maxPlannerCalls: budget.maxPlannerCalls },
          status: "info",
        });
      }

      const stepNumber = working.budget.steps + 1;
      const corrections: string[] = [];
      let proposal: PlanProposal | null = null;
      let validatedArgs: unknown = null;
      let spec: ToolSpec | null = null;
      let attempts = 0;

      while (attempts < maxInvalidPlans) {
        if (activePlanner.name === "gemini" && working.budget.plannerCalls >= working.budget.maxPlannerCalls) {
          activePlanner = new LocalPlanner();
          await emit({
            phase: "system",
            type: "budget.exhausted",
            title: "Planner call budget reached",
            summary: `The Gemini planner reached its ${working.budget.maxPlannerCalls}-call budget. The deterministic local policy takes over.`,
            output: { scope: "plannerCalls", plannerCalls: working.budget.plannerCalls, maxPlannerCalls: working.budget.maxPlannerCalls },
            status: "info",
          });
        }

        working.budget.plannerCalls += 1;
        let raw: PlanProposal;
        try {
          raw = await activePlanner.plan({
            state: working,
            tools: registry.catalogue(),
            corrections,
            recentEvents: events.slice(-10).map((e) => ({
              step: e.step ?? null,
              tool: e.tool,
              type: e.type,
              summary: e.summary,
              status: e.status,
            })),
          });
        } catch (error) {
          if (activePlanner.name === "gemini") {
            const detail = errorMessage(error);
            activePlanner = new LocalPlanner();
            await emit({
              phase: "system",
              type: "planner.fallback",
              title: "Gemini planner unavailable — using local policy",
              summary: `The Gemini planner did not return a usable plan (${detail.slice(0, 200)}). The deterministic local policy takes over for the rest of this run.`,
              output: { requested: "gemini", used: "local", reason: error instanceof PlannerProviderError ? error.message.slice(0, 200) : "provider_error" },
              status: "blocked",
            });
            await persist(working);
            continue;
          }
          throw error;
        }

        const rawTool = typeof raw.tool === "string" ? raw.tool : "";
        const reasonText =
          typeof raw.reason === "string" && raw.reason.trim().length > 0
            ? raw.reason.trim().slice(0, 500)
            : "The planner did not give a reason.";

        const validation = registry.validate(rawTool, raw.args);
        if (!validation.ok) {
          attempts += 1;
          corrections.push(validation.error);
          await emit({
            phase: "system",
            step: stepNumber,
            type: "plan.invalid",
            tool: rawTool.slice(0, 60) || "unknown",
            title: "Proposed step rejected by server validation",
            summary: validation.error,
            reason: reasonText,
            output: { attempt: attempts },
            status: "blocked",
          });
          await persist(working);
          continue;
        }

        const toolSpec = registry.get(rawTool)!;
        const guardMessage = toolSpec.guard?.(working, validation.args, toolContext) ?? null;
        if (guardMessage) {
          attempts += 1;
          corrections.push(`Tool "${rawTool}" cannot run in the current state: ${guardMessage}`);
          await emit({
            phase: "system",
            step: stepNumber,
            type: "plan.invalid",
            tool: rawTool,
            title: `“${toolSpec.title}” rejected by state guard`,
            summary: guardMessage,
            reason: reasonText,
            output: { attempt: attempts },
            status: "blocked",
          });
          await persist(working);
          continue;
        }

        proposal = {
          tool: rawTool,
          args: (validation.args ?? {}) as Record<string, unknown>,
          reason: reasonText,
        };
        validatedArgs = validation.args;
        spec = toolSpec;
        break;
      }

      if (!proposal || !spec) {
        working.status = "PAUSED";
        working.nextAction =
          "No valid next step could be chosen. Resume the investigation to try again, or add more detail to the case.";
        await emit({
          phase: "system",
          step: stepNumber,
          type: "run.paused",
          title: "Investigation paused — no valid next step",
          summary:
            "The planner's proposals were rejected by server validation or state guards and no valid step remained. No rejected tool was executed.",
          status: "blocked",
        });
        await persist(working);
        outcome = "paused";
        break;
      }

      // Loop detection: the same tool + validated arguments may run twice, not three times.
      const loopKey = stableArgsKey(proposal.tool, validatedArgs);
      const seenCount = loopCounts.get(loopKey) ?? 0;
      if (seenCount >= 2) {
        working.status = "PAUSED";
        working.nextAction =
          "The investigation paused because the same step repeated without moving forward. Review the findings so far or add new information.";
        await emit({
          phase: "system",
          step: stepNumber,
          tool: proposal.tool,
          type: "loop.detected",
          title: "Repeated step blocked",
          summary: `The planner proposed “${spec.title}” with the same validated arguments for the third time. The loop guard stopped the run before executing it again.`,
          reason: proposal.reason,
          output: { tool: proposal.tool, repeats: seenCount + 1 },
          status: "blocked",
        });
        await emit({
          phase: "system",
          step: stepNumber,
          type: "run.paused",
          title: "Investigation paused — loop guard",
          summary: "A repeated step was blocked. State is preserved so you can review or add information.",
          status: "blocked",
        });
        await persist(working);
        outcome = "paused";
        break;
      }

      // Commit the step to the budget before executing so the trace and state agree.
      working.budget.steps = stepNumber;
      working.budget.toolCalls += 1;
      working.updatedAt = now().toISOString();
      await emit({
        phase: "step",
        step: stepNumber,
        tool: proposal.tool,
        type: "step.planned",
        title: spec.title,
        summary: proposal.reason,
        reason: proposal.reason,
        args: validatedArgs as Record<string, unknown>,
        status: "active",
      });
      await persist(working);

      // ── Execute with timeout and bounded retry for transient failures ────
      const execStarted = now().getTime();
      let toolOutcome: ToolOutcome | null = null;
      let execError: unknown = null;
      const maxExecAttempts = 1 + Math.max(0, spec.maxRetries);
      for (let attempt = 0; attempt < maxExecAttempts; attempt += 1) {
        try {
          toolOutcome = await withTimeout(
            spec.execute(validatedArgs, toolContext, working),
            spec.timeoutMs,
            proposal.tool,
          );
          execError = null;
          break;
        } catch (error) {
          execError = error;
          if (!isTransient(error) || attempt === maxExecAttempts - 1) break;
          await sleep(retryBaseMs * 2 ** attempt);
        }
      }
      const durationMs = Math.max(0, now().getTime() - execStarted);

      if (!toolOutcome) {
        const failure = describeFailure(execError);
        await emit({
          phase: "step",
          step: stepNumber,
          tool: proposal.tool,
          type: "step.failed",
          title: spec.title,
          summary: failure,
          observation: failure,
          status: "error",
          errorCode: execError instanceof ToolTimeoutError ? "timeout" : "tool_error",
          durationMs,
        });
        working.status = "PAUSED";
        working.nextAction =
          "A tool failed before completing. The last committed state was kept. Resume the investigation to retry from this step.";
        await emit({
          phase: "system",
          step: stepNumber,
          type: "run.paused",
          title: "Investigation paused — tool failure",
          summary:
            "The step did not complete. No partial output was applied; resume the run to retry from the preserved state.",
          status: "blocked",
        });
        await persist(working);
        outcome = "failed";
        break;
      }

      // ── Reduce: apply the outcome to a copy, validate, then commit ───────
      const signatureBefore = stateSignature(working);
      let reduction: ToolReduction = {};
      let nextState: CaseState | null = null;
      try {
        const draft = structuredClone(working);
        reduction = spec.reduce(draft, validatedArgs, toolOutcome, toolContext) ?? {};
        const parsed = caseStateSchema.safeParse(draft);
        if (parsed.success) {
          nextState = parsed.data;
          nextState.updatedAt = now().toISOString();
        } else {
          const detail = parsed.error.issues
            .map((issue) => `${issue.path.join(".") || "state"}: ${issue.message}`)
            .slice(0, 4)
            .join("; ");
          execError = new Error(`The reduced case state failed validation (${detail}).`);
        }
      } catch (error) {
        execError = error;
      }

      if (!nextState) {
        const failure = describeFailure(execError);
        await emit({
          phase: "step",
          step: stepNumber,
          tool: proposal.tool,
          type: "step.failed",
          title: spec.title,
          summary: `The step output could not be applied safely: ${failure}`,
          observation: failure,
          status: "error",
          errorCode: "reducer_error",
          durationMs,
        });
        working.status = "PAUSED";
        working.nextAction =
          "A step could not be applied safely. The previous state was kept; resume the investigation or add more detail.";
        await emit({
          phase: "system",
          step: stepNumber,
          type: "run.paused",
          title: "Investigation paused — output rejected",
          summary: "The step's output was discarded so that no invalid state was saved.",
          status: "blocked",
        });
        await persist(working);
        outcome = "failed";
        break;
      }

      // ── Emit step completion then commit the state ───────────────────────
      const stepEventStatus = toolOutcome.status ?? "done";
      await emit({
        phase: "step",
        step: stepNumber,
        tool: proposal.tool,
        type: "step.completed",
        title: spec.title,
        summary: toolOutcome.observation,
        reason: proposal.reason,
        args: validatedArgs as Record<string, unknown>,
        observation: toolOutcome.observation,
        output: toolOutcome.output,
        provenance: toolOutcome.provenance,
        status: stepEventStatus,
        durationMs,
      });

      if (reduction.emergency) {
        await emit({
          phase: "system",
          step: stepNumber,
          tool: proposal.tool,
          type: "emergency.detected",
          title: "Emergency guidance takes priority",
          summary:
            "Immediate-danger signals were detected after new information was processed. Emergency guidance takes priority and the analysis stops.",
          output: {
            matchedRules: nextState.urgency?.reasons ?? [],
            emergencyNumbers: { emergency: "112", womenHelpline: "181" },
          },
          status: "emergency",
        });
      }

      await persist(nextState);
      working = nextState;
      loopCounts.set(loopKey, seenCount + 1);

      // Observable progress check (state projection excludes bookkeeping fields).
      const progressed = stateSignature(working) !== signatureBefore;
      noProgressCount = progressed ? 0 : noProgressCount + 1;

      if (reduction.stop) {
        const stopEvent = reduction.stopEvent ?? "run.paused";
        const stopStatus = reduction.stopStatus ?? (stopEvent === "run.completed" ? "done" : "needs_user");
        await emit({
          phase: "system",
          step: stepNumber,
          tool: proposal.tool,
          type: stopEvent,
          title: endTitle(stopStatus, proposal.tool),
          summary:
            stopEvent === "run.completed" && stopStatus === "done"
              ? toolOutcome.observation
              : toolOutcome.observation,
          status: stopStatus,
        });
        outcome = outcomeFromStop(stopEvent, stopStatus);
        finished = true;
        break;
      }

      if (noProgressCount >= 4) {
        working.status = "PAUSED";
        working.updatedAt = now().toISOString();
        working.nextAction =
          "The last four steps did not change the case. Review the findings or add new information before resuming.";
        await emit({
          phase: "system",
          step: stepNumber,
          type: "no_progress",
          title: "No observable progress",
          summary:
            "Four consecutive steps left the case state unchanged. The run paused instead of spending more of the step budget.",
          status: "blocked",
        });
        await emit({
          phase: "system",
          step: stepNumber,
          type: "run.paused",
          title: "Investigation paused — no progress",
          summary: "The investigation paused because steps were not changing the case. State is preserved.",
          status: "blocked",
        });
        await persist(working);
        outcome = "paused";
        break;
      }
    }
  } catch (error) {
    // Unexpected internal failure: never throw away the last committed state.
    const message = errorMessage(error).slice(0, 240);
    working = structuredClone(initial);
    working.status = "PAUSED";
    working.nextAction = "An unexpected error paused this run. Resume the investigation to try again.";
    working.updatedAt = now().toISOString();
    await emit({
      phase: "system",
      type: "run.failed",
      title: "Run stopped by an unexpected error",
      summary: `The run stopped safely: ${message}`,
      errorCode: "internal_error",
      status: "error",
    });
    await emit({
      phase: "system",
      type: "run.paused",
      title: "Investigation paused",
      summary: "The last committed state was preserved. Resume the investigation to try again.",
      status: "blocked",
    });
    await persist(working);
    return { state: working, events, outcome: "failed", planner: plannerUsed };
  }

  return { state: working, events, outcome, planner: plannerUsed };
}

/** Returns a short human-readable planner label for UI/status surfaces. */
export function plannerLabel(planner: "local" | "gemini"): string {
  return planner === "gemini" ? "Gemini planner" : "Deterministic local planner";
}

export type { EvidenceItem };
