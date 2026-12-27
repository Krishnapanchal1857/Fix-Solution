"use client";

import {
  BookOpen,
  Camera,
  CheckCircle2,
  ClipboardList,
  Layers,
  PenLine,
  Send,
  ShieldAlert,
  Square,
  type LucideIcon,
} from "lucide-react";
import type { AgentEvent, CaseState, EventStatus } from "@/domain/schemas";
import { cn } from "@/lib/utils";

type Tone = "done" | "active" | "waiting" | "emergency" | "blocked" | "idle";

interface StageDef {
  id: string;
  label: string;
  Icon: LucideIcon;
  tools: string[];
  types?: string[];
}

const STAGES: StageDef[] = [
  { id: "intake", label: "Intake & consent", Icon: ClipboardList, tools: [] },
  { id: "classify", label: "Classify issue", Icon: Layers, tools: ["classify_issue"] },
  { id: "urgency", label: "Urgency gate", Icon: ShieldAlert, tools: ["check_urgency"], types: ["emergency.detected"] },
  { id: "evidence", label: "Read evidence", Icon: Camera, tools: ["analyze_photo", "extract_document_or_label"], types: ["evidence.added"] },
  {
    id: "sources",
    label: "Check sources",
    Icon: BookOpen,
    tools: ["reverse_geocode", "lookup_authority", "retrieve_legal_sources", "verify_legal_match", "lookup_food_additive", "check_duplicates"],
  },
  { id: "draft", label: "Draft & verify", Icon: PenLine, tools: ["draft_complaint", "verify_draft"] },
  { id: "approval", label: "Your approval", Icon: Square, tools: ["request_approval"], types: ["approval.recorded"] },
  { id: "handoff", label: "Official handoff", Icon: Send, tools: ["open_official_channel"], types: ["handoff.opened"] },
];

const STATUS_TEXT: Record<Tone, string> = {
  done: "Done",
  active: "Running",
  waiting: "Needs you",
  emergency: "Emergency exit",
  blocked: "Stopped",
  idle: "Not run yet",
};

function toneFromEventStatus(status: EventStatus): Tone {
  switch (status) {
    case "active":
      return "active";
    case "done":
      return "done";
    case "needs_user":
      return "waiting";
    case "emergency":
      return "emergency";
    case "blocked":
    case "error":
      return "blocked";
    default:
      return "done";
  }
}

function stageEvents(stage: StageDef, events: AgentEvent[]): AgentEvent[] {
  return events.filter((e) => stage.tools.includes(e.tool ?? "") || (stage.types?.includes(e.type) ?? false));
}

function shorten(text: string, max = 86): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

interface StageView {
  def: StageDef;
  tone: Tone;
  detail: string;
  event: AgentEvent | null;
  eventCount: number;
  clickable: boolean;
}

/** Derives the canvas purely from stored case state and recorded agent events. */
function buildStages(state: CaseState, events: AgentEvent[]): StageView[] {
  const out: StageView[] = [];
  for (const def of STAGES) {
    const mine = stageEvents(def, events);
    const latest = mine.length > 0 ? mine[mine.length - 1]! : null;
    let tone: Tone = "idle";
    let detail = "";
    let clickable = latest !== null;

    switch (def.id) {
      case "intake": {
        tone = "done";
        clickable = false;
        detail = `${state.description.trim().split(/\s+/).filter(Boolean).length} words · AI consent given`;
        break;
      }
      case "classify": {
        if (latest) tone = toneFromEventStatus(latest.status);
        else if (state.classification) tone = "done";
        detail = state.classification
          ? `${state.classification.label}${typeof state.classification.confidence === "number" ? ` · ${Math.round(state.classification.confidence * 100)}% confidence` : ""}`
          : "No classification recorded yet";
        break;
      }
      case "urgency": {
        if (state.urgency?.level === "emergency" || events.some((e) => e.type === "emergency.detected")) tone = "emergency";
        else if (latest) tone = toneFromEventStatus(latest.status);
        else if (state.urgency) tone = "done";
        detail = state.urgency
          ? state.urgency.level === "emergency"
            ? "Emergency wording — AI path stopped, help first"
            : `${state.urgency.label} (${state.urgency.level})`
          : "Checked before any AI step";
        break;
      }
      case "evidence": {
        if (latest) tone = toneFromEventStatus(latest.status);
        else if (state.evidence.length > 0) tone = "done";
        detail =
          state.evidence.length > 0
            ? `${state.evidence.length} attachment${state.evidence.length === 1 ? "" : "s"} · ${state.evidence.filter((e) => e.status === "analyzed").length} analyzed`
            : "No attachments were added";
        break;
      }
      case "sources": {
        if (latest) tone = toneFromEventStatus(latest.status);
        else if (state.legalVerified || state.legalMatches.length > 0 || state.authorities.length > 0) tone = "done";
        const total = state.legalMatches.length + state.authorities.length;
        detail =
          total > 0
            ? `${total} source${total === 1 ? "" : "s"} surfaced · ${state.legalVerified ? "legal gate passed" : "legal gate not passed"}`
            : state.authorities.length === 0 && events.some((e) => def.tools.includes(e.tool ?? ""))
              ? "Looked up — nothing eligible surfaced"
              : "Registry & source checks";
        if (!latest && total === 0 && state.legalMatches.length === 0 && !state.legalVerified) {
          // state fallback handled above; keep idle copy
        }
        break;
      }
      case "draft": {
        if (latest) tone = toneFromEventStatus(latest.status);
        else if (state.draft) tone = "done";
        detail = state.draft ? `Draft v${state.draft.version} · ${state.draft.editedByUser ? "edited by you" : "agent draft"}` : "No draft recorded";
        break;
      }
      case "approval": {
        const lastApproval = state.approvals.length > 0 ? state.approvals[state.approvals.length - 1]! : null;
        if (state.pendingApproval) {
          tone = "waiting";
          detail = `Waiting for you: ${shorten(state.pendingApproval.channelName, 46)}`;
          if (!latest) clickable = false;
        } else if (lastApproval) {
          tone = lastApproval.decision === "approved" ? "done" : "blocked";
          detail = lastApproval.decision === "approved" ? "You approved the exact handoff payload" : "You rejected the handoff — nothing opened";
        } else {
          tone = "idle";
          detail = "You decide — approving never submits";
        }
        break;
      }
      case "handoff": {
        if (state.officialChannel) {
          tone = latest ? toneFromEventStatus(latest.status) : "done";
          if (state.officialChannel.isSimulation) detail = `Simulated channel: ${shorten(state.officialChannel.channelName, 40)}`;
          else if (state.officialChannel.openedAt) detail = `Link opened — ${shorten(state.officialChannel.channelName, 38)}`;
          else detail = `Prepared for ${shorten(state.officialChannel.channelName, 38)} — you submit`;
        } else {
          tone = "idle";
          detail = "No official portal link prepared";
        }
        break;
      }
      default:
        break;
    }

    out.push({ def, tone, detail, event: latest, eventCount: mine.length, clickable: clickable && latest !== null });
  }

  // Evidence stage only earns a slot when there is evidence or a recorded evidence step.
  const evidence = out.find((s) => s.def.id === "evidence");
  if (evidence && evidence.eventCount === 0 && state.evidence.length === 0) {
    return out.filter((s) => s.def.id !== "evidence");
  }
  return out;
}

/**
 * Live investigation canvas: a stage map whose only inputs are persisted case
 * state and stored AgentEvent rows. Nothing is simulated here — idle stages
 * simply say no step has been recorded.
 */
export function InvestigationCanvas({
  state,
  events,
  busy,
  onSelectEvent,
}: {
  state: CaseState;
  events: AgentEvent[];
  busy: boolean;
  onSelectEvent: (event: AgentEvent) => void;
}) {
  const stages = buildStages(state, events);
  return (
    <section className="panel overflow-hidden" aria-label="Live investigation canvas" data-testid="investigation-canvas">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <div className="eyebrow">Live canvas</div>
          <h2 className="m-0 mt-0.5 text-[15px] font-semibold text-ink">Investigation map</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
          {busy && (
            <span className="tag tag-accent" role="status">
              Agent running
            </span>
          )}
          <span className="font-mono text-[10.5px]">
            {events.length} stored event{events.length === 1 ? "" : "s"} · derived from the case log only
          </span>
        </div>
      </div>

      <div className="thin-scroll overflow-x-auto px-3 py-3 sm:px-4">
        <ol className="m-0 flex min-w-max list-none items-stretch p-0">
          {stages.map((stage, index) => {
            const { def, tone, detail, event, eventCount, clickable } = stage;
            const Icon = def.Icon;
            return (
              <li key={def.id} className="flex items-stretch">
                <button
                  type="button"
                  className={cn(
                    "canvas-node flex w-[176px] flex-col px-3 py-2.5 text-left",
                    !clickable && "cursor-default",
                  )}
                  data-tone={tone}
                  data-testid={`canvas-stage-${def.id}`}
                  disabled={!clickable}
                  aria-label={`${def.label}: ${STATUS_TEXT[tone]}. ${detail}${clickable ? ". Open the recorded step." : ""}`}
                  onClick={() => {
                    if (clickable && event) onSelectEvent(event);
                  }}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span
                      aria-hidden
                      className={cn(
                        "grid h-8 w-8 place-items-center rounded-xl border border-line bg-bg/50",
                        tone === "done" && "text-teal",
                        tone === "active" && "text-accent",
                        tone === "waiting" && "text-amber",
                        tone === "emergency" || tone === "blocked" ? "text-red" : "",
                        tone === "idle" && "text-muted",
                      )}
                    >
                      {tone === "done" && def.id === "approval" ? <CheckCircle2 size={16} /> : <Icon size={16} />}
                    </span>
                    <span className="font-mono text-[10px] text-muted">{String(index + 1).padStart(2, "0")}</span>
                  </span>
                  <span className="mt-2 block text-[13px] font-semibold leading-snug text-ink">{def.label}</span>
                  <span className="mt-1 line-clamp-2 block min-h-[2.6em] text-[11.5px] leading-snug text-soft">{detail}</span>
                  <span className="mt-2 flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        "font-mono text-[10px] uppercase tracking-[0.1em]",
                        tone === "done" && "text-teal",
                        tone === "active" && "text-accent",
                        tone === "waiting" && "text-amber",
                        (tone === "emergency" || tone === "blocked") && "text-red",
                        tone === "idle" && "text-muted",
                      )}
                    >
                      {STATUS_TEXT[tone]}
                    </span>
                    {clickable && (
                      <span className="font-mono text-[10px] text-muted">
                        {eventCount} event{eventCount === 1 ? "" : "s"} ↗
                      </span>
                    )}
                  </span>
                </button>
                {index < stages.length - 1 && <span aria-hidden className="canvas-connector my-auto ml-1.5 h-px w-5 shrink-0" />}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
