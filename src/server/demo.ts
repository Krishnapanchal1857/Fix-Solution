import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import {
  buildDemoEvidence,
  demoPerceptionFixture,
  DEMO_BANNER,
  getDemoScenario,
  type DemoScenario,
  type DemoScenarioId,
} from "@/agent/fixtures";
import { runAgent } from "@/agent/orchestrator";
import { LocalPlanner } from "@/agent/tools";
import { createFixturePerceptionProvider, type PerceptionProvider } from "@/ai/perception";
import {
  approvalInputSchema,
  caseStateSchema,
  editDraftInputSchema,
  respondInputSchema,
  statusActionInputSchema,
  type AgentEvent,
  type CaseState,
  type StatusActionInput,
} from "@/domain/schemas";
import { createInitialCaseState, eventFor } from "@/domain/state";
import { applyApproval, applyDraftEdit, applyRespond, applyStatusAction } from "./case-actions";
import type { AppConfig } from "./config";
import { HttpError, type NdjsonSend } from "./http";
import { checkRunnable } from "./cases";

/* ── Sealed demo token (AES-256-GCM, bound to the session and scenario) ──── */

const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
export const MAX_DEMO_TOKEN_LENGTH = 200_000;

interface SealedPayload {
  v: 1;
  sid: string;
  scenarioId: DemoScenarioId;
  exp: number;
  seq: number;
  state: CaseState;
}

function demoKey(config: AppConfig): Buffer {
  return createHash("sha256").update(`fixsolution-demo-token:${config.sessionSecret}`).digest();
}

function aadFor(sid: string, scenarioId: string): Buffer {
  return Buffer.from(`v1:${sid}:${scenarioId}`, "utf8");
}

/** Preview data URLs are deterministic per scenario and re-attached on open, keeping the token small. */
function stripPreviews(state: CaseState): CaseState {
  const copy = structuredClone(state);
  for (const item of copy.evidence) delete item.previewDataUrl;
  return copy;
}

function attachPreviews(state: CaseState, scenario: DemoScenario): CaseState {
  const previews = new Map(buildDemoEvidence(scenario, state.createdAt).map((e) => [e.id, e.previewDataUrl]));
  const copy = structuredClone(state);
  for (const item of copy.evidence) {
    const preview = previews.get(item.id);
    if (preview) item.previewDataUrl = preview;
  }
  return copy;
}

export function sealDemoToken(payload: Omit<SealedPayload, "v">, config: AppConfig): string {
  const body: SealedPayload = { v: 1, ...payload, state: stripPreviews(payload.state) };
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", demoKey(config), iv);
  cipher.setAAD(aadFor(payload.sid, payload.scenarioId));
  const plaintext = Buffer.from(JSON.stringify(body), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function openDemoToken(
  token: string,
  expected: { sid: string; scenarioId: DemoScenarioId },
  config: AppConfig,
  nowMs: number = Date.now(),
): { state: CaseState; seq: number } {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_DEMO_TOKEN_LENGTH) {
    throw new HttpError(400, "The demo session token is missing or too large. Restart the demo scenario.", "demo_token_invalid");
  }
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new HttpError(400, "The demo session token is not in a recognised format. Restart the demo scenario.", "demo_token_invalid");
  }
  try {
    const iv = Buffer.from(parts[1]!, "base64url");
    const tag = Buffer.from(parts[2]!, "base64url");
    const ciphertext = Buffer.from(parts[3]!, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", demoKey(config), iv);
    decipher.setAAD(aadFor(expected.sid, expected.scenarioId));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = z
      .object({
        v: z.literal(1),
        sid: z.string(),
        scenarioId: z.string(),
        exp: z.number(),
        seq: z.number().int().nonnegative(),
        state: caseStateSchema,
      })
      .safeParse(JSON.parse(plaintext));
    if (!parsed.success) {
      throw new HttpError(400, "The demo session token could not be read. Restart the demo scenario.", "demo_token_invalid");
    }
    const data = parsed.data;
    if (data.sid !== expected.sid) {
      throw new HttpError(403, "This demo session token belongs to a different browser session.", "demo_token_session_mismatch");
    }
    if (data.scenarioId !== expected.scenarioId) {
      throw new HttpError(400, "This demo session token belongs to a different scenario. Restart the demo scenario.", "demo_token_scenario_mismatch");
    }
    if (data.exp <= nowMs) {
      throw new HttpError(410, "This demo session has expired. Restart the demo scenario.", "demo_token_expired");
    }
    const scenario = getDemoScenario(data.scenarioId);
    if (!scenario) throw new HttpError(400, "Unknown demo scenario.", "unknown_scenario");
    return { state: attachPreviews(data.state, scenario), seq: data.seq };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(
      400,
      "The demo session token is invalid or was modified. Restart the demo scenario.",
      "demo_token_invalid",
    );
  }
}

/* ── Input schema ────────────────────────────────────────────────────────── */

export const demoActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("respond"), answer: respondInputSchema.shape.answer }).strict(),
  z.object({ type: z.literal("approval"), decision: approvalInputSchema.shape.decision, note: approvalInputSchema.shape.note }).strict(),
  z.object({ type: z.literal("edit_draft"), body: editDraftInputSchema.shape.body }).strict(),
  z.object({ type: z.literal("status"), action: statusActionInputSchema }).strict(),
]);
export type DemoAction = z.infer<typeof demoActionSchema>;

export const demoRunInputSchema = z
  .object({
    scenarioId: z.enum(["pothole", "bribe", "food_label", "stalking"]),
    token: z.string().min(1).max(MAX_DEMO_TOKEN_LENGTH).optional(),
    action: demoActionSchema.optional(),
  })
  .strict();
export type DemoRunInput = z.infer<typeof demoRunInputSchema>;

/* ── Stateless demo runner ───────────────────────────────────────────────── */

function freshDemoState(scenario: DemoScenario, config: AppConfig, now: Date): CaseState {
  const base = createInitialCaseState(
    {
      description: scenario.description,
      language: scenario.language,
      title: scenario.caseTitle,
      locationLabel: scenario.locationLabel,
      consents: scenario.consents,
    },
    { maxSteps: config.maxAgentSteps, maxPlannerCalls: config.maxPlannerCalls, now },
  );
  base.isDemo = true;
  base.demoScenarioId = scenario.id;
  base.evidence = buildDemoEvidence(scenario, now.toISOString());
  return base;
}

function demoPerception(scenario: DemoScenario): PerceptionProvider | null {
  const fixture = demoPerceptionFixture(scenario);
  return fixture ? createFixturePerceptionProvider(fixture) : null;
}

function decodePreview(dataUrl: string): Uint8Array | null {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return null;
  try {
    return new Uint8Array(Buffer.from(dataUrl.slice(comma + 1), "base64"));
  } catch {
    return null;
  }
}

const RUNNABLE_AFTER_STATUS: StatusActionInput["action"][] = ["reopen", "complete_follow_up"];

/**
 * Runs one demo turn. Everything is computed from the sealed token on each
 * request — nothing is written to the case store, no external service is
 * called, and the fixture perception provider is used for image analysis.
 */
export async function runDemoTurn(input: DemoRunInput, ctx: { sid: string; config: AppConfig }, send: NdjsonSend): Promise<void> {
  const scenario = getDemoScenario(input.scenarioId);
  if (!scenario) throw new HttpError(400, "Unknown demo scenario.", "unknown_scenario");
  const now = new Date();

  let state: CaseState;
  let seq: number;
  const preEvents: AgentEvent[] = [];

  if (input.token) {
    const opened = openDemoToken(input.token, { sid: ctx.sid, scenarioId: scenario.id }, ctx.config, now.getTime());
    state = opened.state;
    seq = opened.seq;
  } else {
    if (input.action) {
      throw new HttpError(400, "Start the demo scenario before sending an action.", "demo_not_started");
    }
    state = freshDemoState(scenario, ctx.config, now);
    seq = 0;
  }

  let shouldRun = !input.token;

  if (input.action) {
    const action = input.action;
    if (action.type === "respond") {
      if (!state.pendingQuestion) {
        throw new HttpError(409, "The demo is not waiting for an answer right now.", "no_pending_question");
      }
      state = applyRespond(state, { answer: action.answer }, now);
      shouldRun = true;
    } else if (action.type === "approval") {
      const pending = state.pendingApproval;
      if (!pending) {
        throw new HttpError(409, "The demo is not waiting for an approval decision right now.", "no_pending_approval");
      }
      const decided = applyApproval(state, action, now);
      state = decided.state;
      seq += 1;
      const approvalEvent = eventFor(state, seq, {
        phase: "system",
        type: "approval.recorded",
        title:
          decided.record.decision === "approved"
            ? `You approved opening ${pending.channelName} in a new tab (demo)`
            : `You rejected opening ${pending.channelName} (demo)`,
        summary:
          decided.record.decision === "approved"
            ? `Demonstration only: you approved the exact handoff preview for draft version ${pending.draftVersion}. Nothing will be sent anywhere; the next step prepares a simulated handoff.`
            : `You rejected the handoff preview for draft version ${pending.draftVersion}. Nothing was handed off or submitted.`,
        output: {
          decision: decided.record.decision,
          payloadHashPrefix: decided.record.payloadHash.slice(0, 12),
          draftVersion: pending.draftVersion,
          channel: pending.channelName,
          simulated: true,
        },
        provenance: "USER_CONFIRMED",
        status: "info",
      });
      preEvents.push(approvalEvent);
      shouldRun = true;
    } else if (action.type === "edit_draft") {
      state = applyDraftEdit(state, { body: action.body }, now);
      seq += 1;
      const draft = state.draft!;
      const blocking = draft.verification.issues.filter((i) => i.severity === "blocking").length;
      preEvents.push(
        eventFor(state, seq, {
          phase: "system",
          type: "branch.note",
          tool: "verify_draft",
          title: "Demo draft edited and re-verified",
          summary: draft.verification.passed
            ? `Demo draft version ${draft.version} was saved. Every claim-bearing sentence passed verification; any earlier approval was cleared.`
            : `Demo draft version ${draft.version} was saved, but verification found ${blocking} blocking issue(s). Approval stays blocked until they are fixed.`,
          output: { draftId: draft.id, version: draft.version, passed: draft.verification.passed, blockingIssues: blocking, simulated: true },
          provenance: "USER_PROVIDED",
          status: draft.verification.passed ? "info" : "blocked",
        }),
      );
      shouldRun = true;
    } else if (action.type === "status") {
      const result = applyStatusAction(state, action.action, now);
      state = result.state;
      for (const pendingEvent of result.events) {
        seq += 1;
        preEvents.push(
          eventFor(state, seq, {
            phase: "system",
            type: pendingEvent.type,
            title: pendingEvent.title,
            summary: pendingEvent.summary,
            output: pendingEvent.output,
            provenance: "USER_PROVIDED",
            status: "info",
          }),
        );
      }
      shouldRun = RUNNABLE_AFTER_STATUS.includes(action.action.action) && checkRunnable(state).ok;
    }
  }

  for (const event of preEvents) send({ type: "event", event });

  let finalState = state;
  if (shouldRun) {
    const result = await runAgent({
      state,
      config: ctx.config,
      planner: new LocalPlanner(),
      perception: demoPerception(scenario),
      loadEvidence: async (item) =>
        item.previewDataUrl ? decodePreview(item.previewDataUrl) : null,
      relatedCases: [],
      now: () => new Date(),
      nextSeq: () => {
        seq += 1;
        return seq;
      },
      emit: (event) => {
        send({ type: "event", event });
      },
      // Demo state is never persisted; the sealed token is the only carrier.
      persist: () => undefined,
    });
    finalState = result.state;
    const token = sealDemoToken({ sid: ctx.sid, scenarioId: scenario.id, exp: now.getTime() + TOKEN_TTL_MS, seq, state: finalState }, ctx.config);
    send({ type: "state", state: finalState, outcome: result.outcome, planner: result.planner, demoToken: token, demoBanner: DEMO_BANNER });
    return;
  }

  const token = sealDemoToken({ sid: ctx.sid, scenarioId: scenario.id, exp: now.getTime() + TOKEN_TTL_MS, seq, state: finalState }, ctx.config);
  send({ type: "state", state: finalState, outcome: "paused", planner: "local", demoToken: token, demoBanner: DEMO_BANNER });
}
