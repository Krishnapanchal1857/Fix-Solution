"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  ExternalLink,
  MessageCircleQuestion,
  PenLine,
  RefreshCw,
  Send,
  ShieldAlert,
  ThumbsDown,
  ThumbsUp,
  UserCheck,
  X,
} from "lucide-react";
import { EMERGENCY_NUMBERS, STATUS_LABEL } from "@/domain/constants";
import type { CaseState, PendingApproval, PendingQuestion, StatusActionInput } from "@/domain/schemas";
import { displayStatus } from "@/domain/state";
import { QUESTION_KIND_LABEL } from "@/lib/explain";
import { cn, formatDateTime, safeHostname } from "@/lib/utils";
import { ProvenanceTag } from "./ProvenanceTag";

export type StatusAction = StatusActionInput["action"];

const SESSION_STARTED_AT = Date.now();

function localDateInput(fromMs: number): string {
  const d = new Date(fromMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function defaultFollowUpWhen(fromMs: number): string {
  const d = new Date(fromMs + 7 * 86400000);
  d.setHours(10, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface DecisionDockProps {
  state: CaseState;
  mode: "live" | "demo";
  busy: boolean;
  canRun?: boolean;
  runHint?: string;
  onAnswer: (answer: string) => void;
  onApproval: (decision: "approve" | "reject", note?: string) => void;
  onEditDraft: (body: string) => void;
  onStatus: (action: StatusAction, extra?: Partial<StatusActionInput>) => void;
  onRun: () => void;
}

function DockShell({
  tone,
  icon,
  eyebrow,
  title,
  children,
  testId,
}: {
  tone: "accent" | "amber" | "teal" | "red" | "neutral";
  icon: React.ReactNode;
  eyebrow: string;
  title: string;
  children: React.ReactNode;
  testId?: string;
}) {
  const toneClass =
    tone === "red"
      ? "border-red/60 bg-[var(--red-soft)]"
      : tone === "amber"
        ? "border-amber/50 bg-[var(--amber-soft)]"
        : tone === "teal"
          ? "border-teal/45 bg-[var(--teal-soft)]"
          : tone === "accent"
            ? "border-accent/55 bg-[var(--accent-soft)]"
            : "border-line bg-elev";
  const iconTone =
    tone === "red" ? "text-red" : tone === "amber" ? "text-amber" : tone === "teal" ? "text-teal" : tone === "accent" ? "text-accent" : "text-soft";
  return (
    <section data-testid={testId} className={cn("reveal rounded-2xl border p-4 sm:p-5", toneClass)} aria-live="polite">
      <div className="flex items-start gap-3">
        <span className={cn("mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-current/25 bg-bg/40", iconTone)} aria-hidden>
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className={cn("eyebrow mb-0.5", iconTone)}>{eyebrow}</div>
          <h2 className="display m-0 text-[24px] leading-tight text-ink sm:text-[27px]">{title}</h2>
          <div className="mt-2.5">{children}</div>
        </div>
      </div>
    </section>
  );
}

/* ── Emergency ───────────────────────────────────────────────────────────── */

function EmergencyDock({ state }: { state: CaseState }) {
  return (
    <DockShell tone="red" icon={<ShieldAlert size={18} />} eyebrow="Immediate danger" title="Please get emergency help now" testId="emergency-dock">
      <p className="m-0 text-[14px] leading-relaxed text-soft">
        Your description contains wording that suggests immediate danger. This investigation has stopped and will not continue while that wording is present.
        FixSolution does not dispatch help and cannot send anyone to you.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <a href={`tel:${EMERGENCY_NUMBERS.emergency}`} className="btn btn-danger btn-lg justify-start border-red bg-bg/50 text-[16px] font-bold">
          <ShieldAlert aria-hidden size={18} />
          <span>Call {EMERGENCY_NUMBERS.emergency}</span>
          <span className="ml-auto font-mono text-[11px] font-normal opacity-80">police · fire · ambulance</span>
        </a>
        <a href={`tel:${EMERGENCY_NUMBERS.womenHelpline}`} className="btn btn-lg justify-start border-red bg-bg/50 text-[16px] font-bold">
          <span>Call {EMERGENCY_NUMBERS.womenHelpline}</span>
          <span className="ml-auto font-mono text-[11px] font-normal opacity-80">Women Helpline</span>
        </a>
      </div>
      <p className="mt-3 mb-0 text-[13px] leading-relaxed text-soft">
        Calls depend on your network and device. A reference in your answer: “{state.urgency?.reasons?.[0] ?? "immediate-danger phrase detected"}”.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <a href="/safety#emergency" className="btn btn-sm">
          Open emergency information
        </a>
        <span className="tag tag-red self-center">AI not used for this referral</span>
      </div>
    </DockShell>
  );
}

/* ── Pending question ────────────────────────────────────────────────────── */

function QuestionDock({
  question,
  busy,
  onAnswer,
}: {
  question: PendingQuestion;
  busy: boolean;
  onAnswer: (answer: string) => void;
}) {
  const [value, setValue] = useState("");
  const canSubmit = value.trim().length > 0 && !busy;
  const isLocation = question.kind === "location";
  const isEvidence = question.kind === "evidence_confirmation";

  const helper = isLocation
    ? "Answering records this place for the case and your consent to use it for coverage lookup. No GPS or coordinates are requested."
    : isEvidence
      ? "Type the code or text exactly as printed on the pack, for example INS 621. Your answer is marked user-confirmed."
      : "Your answer is recorded as user-confirmed. The agent re-checks classification with it before continuing.";

  return (
    <DockShell
      tone="accent"
      icon={<MessageCircleQuestion size={18} />}
      eyebrow={`${QUESTION_KIND_LABEL[question.kind] ?? "Question"} · needs your input`}
      title="The agent needs one thing from you"
      testId="question-dock"
    >
      <p className="m-0 text-[14.5px] leading-relaxed text-ink">{question.question}</p>
      <p className="mt-1.5 mb-0 text-[12.5px] leading-relaxed text-muted">Why this is asked: {question.reason}</p>

      {question.options && question.options.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Suggested answers">
          {question.options.map((option) => {
            const selected = value === option;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={selected}
                disabled={busy}
                onClick={() => setValue(selected ? "" : option)}
                className={cn(
                  "min-h-10 rounded-xl border px-3.5 py-2 text-left text-[13.5px] font-medium transition-colors",
                  selected ? "border-accent bg-accent text-[var(--accent-ink)]" : "border-line bg-bg text-ink hover:border-line-strong hover:bg-surface2",
                )}
              >
                {option}
              </button>
            );
          })}
        </div>
      )}

      {(question.allowFreeText || !question.options || question.options.length === 0) && (
        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit) onAnswer(value.trim());
          }}
        >
          <label htmlFor={`answer-${question.id}`} className="sr-only">
            {isLocation ? "Area or city" : isEvidence ? "Confirmed label text" : "Your answer"}
          </label>
          <textarea
            id={`answer-${question.id}`}
            className="field min-h-[76px]"
            rows={2}
            maxLength={1200}
            value={value}
            disabled={busy}
            onChange={(e) => setValue(e.target.value)}
            placeholder={isLocation ? "e.g. Dadar, Mumbai" : isEvidence ? "e.g. INS 621" : "Type your answer…"}
            aria-describedby={`answer-help-${question.id}`}
          />
          <div id={`answer-help-${question.id}`} className="mt-1.5 text-[12px] leading-relaxed text-muted">
            {helper}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
              <Send aria-hidden size={15} /> {isEvidence ? "Confirm & continue" : "Answer & continue"}
            </button>
            {busy && (
              <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted" role="status">
                <RefreshCw aria-hidden size={13} className="animate-spin" /> Continuing the investigation…
              </span>
            )}
          </div>
        </form>
      )}

      {question.allowFreeText === false && question.options && question.options.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-primary" disabled={!canSubmit} onClick={() => onAnswer(value.trim())}>
            <Send aria-hidden size={15} /> Answer &amp; continue
          </button>
          <span className="text-[12px] text-muted">Choose one of the options above.</span>
        </div>
      )}
    </DockShell>
  );
}

/* ── Draft editor ────────────────────────────────────────────────────────── */

function DraftEditor({ state, busy, onEditDraft }: { state: CaseState; busy: boolean; onEditDraft: (body: string) => void }) {
  const draft = state.draft!;
  const [body, setBody] = useState(draft.body);
  const blocking = draft.verification.issues.filter((i) => i.severity === "blocking");
  const dirty = body.trim() !== draft.body.trim();
  const canSave = dirty && body.trim().length >= 20 && !busy;

  return (
    <DockShell
      tone={draft.verification.passed ? "neutral" : "amber"}
      icon={<PenLine size={18} />}
      eyebrow={`Draft version ${draft.version}${draft.editedByUser ? " · edited by you" : ""}`}
      title={draft.verification.passed ? "Edit the draft" : "Fix the blocking issues, then re-verify"}
      testId="draft-editor"
    >
      {!draft.verification.passed && blocking.length > 0 && (
        <ul className="mb-3 mt-0 grid list-none gap-1.5 p-0">
          {blocking.map((issue, i) => (
            <li key={i} className="flex items-start gap-2 rounded-lg border border-amber/40 bg-bg/40 px-2.5 py-2 text-[12.5px] leading-relaxed text-soft">
              <AlertTriangle aria-hidden size={14} className="mt-0.5 shrink-0 text-amber" />
              <span>
                {issue.message}
                {issue.claim && <span className="mt-0.5 block font-mono text-[11px] text-muted">“{issue.claim}”</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <label htmlFor="draft-body" className="eyebrow mb-1.5 block">
        Draft text
      </label>
      <textarea
        id="draft-body"
        className="field thin-scroll min-h-[260px] font-sans text-[13.5px] leading-relaxed"
        value={body}
        maxLength={12000}
        disabled={busy}
        onChange={(e) => setBody(e.target.value)}
        spellCheck
      />
      <p className="mt-1.5 mb-0 text-[12px] leading-relaxed text-muted">
        Saving creates version {draft.version + 1} and clears any earlier approval or handoff. Unsupported section numbers, deadlines, phone numbers, URLs or overclaiming wording block approval. Every claim-bearing line must come from a recorded fact, your own account or an eligible source.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" disabled={!canSave} onClick={() => onEditDraft(body.trim())}>
          <CheckCircle2 aria-hidden size={15} /> Save &amp; re-verify
        </button>
        <span className="text-[12px] text-muted">{body.trim().length} / 12000 characters</span>
      </div>
    </DockShell>
  );
}

/* ── Approval ────────────────────────────────────────────────────────────── */

function ApprovalDock({
  state,
  approval,
  busy,
  mode,
  onApproval,
}: {
  state: CaseState;
  approval: PendingApproval;
  busy: boolean;
  mode: "live" | "demo";
  onApproval: (decision: "approve" | "reject", note?: string) => void;
}) {
  const [note, setNote] = useState("");
  const [showPayload, setShowPayload] = useState(true);
  const draft = state.draft;

  return (
    <DockShell
      tone="amber"
      icon={<ThumbsUp size={18} />}
      eyebrow="Explicit approval needed · nothing is sent automatically"
      title="Approve the exact handoff preview?"
      testId="approval-dock"
    >
      <p className="m-0 text-[14px] leading-relaxed text-soft">
        {approval.summary} Approval only unlocks a link and copy-ready draft for you to submit yourself. FixSolution never submits a complaint and never contacts an agency on its own.
      </p>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-line bg-bg/60 px-3 py-2.5">
          <div className="eyebrow mb-1">Channel to be opened</div>
          <div className="text-[13.5px] font-semibold text-ink">{approval.channelName}</div>
          <div className="mt-0.5 break-all font-mono text-[11px] text-muted">{approval.channelUrl}</div>
          <div className="mt-1 text-[11.5px] text-muted">Opens on {safeHostname(approval.channelUrl)} in a new tab after you approve.</div>
        </div>
        <div className="rounded-xl border border-line bg-bg/60 px-3 py-2.5">
          <div className="eyebrow mb-1">Exact payload bound to your approval</div>
          <div className="flex flex-wrap gap-1.5">
            <span className="tag">Draft v{approval.draftVersion}</span>
            <span className="tag">{draft ? `${draft.claims.length} mapped claim lines` : "draft"}</span>
            <span className="tag font-mono" title={approval.payloadHash}>
              hash {approval.payloadHash.slice(0, 12)}…
            </span>
          </div>
          <div className="mt-1 text-[11.5px] text-muted">If the draft, channel or payload changes, this approval becomes invalid and a fresh one is required.</div>
        </div>
      </div>

      <div className="mt-3">
        <div className="eyebrow mb-1">What will be shared with the official site (by you)</div>
        <ul className="m-0 grid list-none gap-1 p-0 text-[13px] leading-relaxed text-soft">
          {approval.whatWillBeShared.map((item, i) => (
            <li key={i} className="flex items-start gap-2">
              <span aria-hidden className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-3">
        <button
          type="button"
          className="btn btn-sm"
          aria-expanded={showPayload}
          aria-controls="approval-payload"
          onClick={() => setShowPayload((v) => !v)}
        >
          <ChevronDown aria-hidden size={14} className={cn("transition-transform", !showPayload && "-rotate-90")} />
          {showPayload ? "Hide" : "Show"} exact draft being approved
        </button>
        {showPayload && (
          <pre
            id="approval-payload"
            className="thin-scroll mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-line bg-bg/70 p-3 font-sans text-[13px] leading-relaxed text-ink"
          >
            {approval.payloadPreview}
          </pre>
        )}
      </div>

      <div className="mt-3">
        <label htmlFor="approval-note" className="eyebrow mb-1 block">
          Note for your own case log (optional)
        </label>
        <input
          id="approval-note"
          className="field"
          value={note}
          maxLength={1000}
          disabled={busy}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Why you are approving or rejecting — kept on this case only"
        />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-primary btn-lg"
          disabled={busy}
          onClick={() => onApproval("approve", note.trim() || undefined)}
          data-testid="approve-handoff"
        >
          <ThumbsUp aria-hidden size={16} /> Approve this handoff
        </button>
        <button
          type="button"
          className="btn btn-danger btn-lg"
          disabled={busy}
          onClick={() => onApproval("reject", note.trim() || undefined)}
          data-testid="reject-handoff"
        >
          <ThumbsDown aria-hidden size={16} /> Reject — no handoff
        </button>
        <span className="text-[12px] leading-relaxed text-muted">
          {mode === "demo" ? "Demo: the decision is simulated and nothing leaves this browser." : "Rejecting keeps your draft and ends the handoff path."}
        </span>
      </div>
    </DockShell>
  );
}

/* ── Handoff, reference, follow-up ───────────────────────────────────────── */

function HandoffDock({
  state,
  mode,
  busy,
  onStatus,
}: {
  state: CaseState;
  mode: "live" | "demo";
  busy: boolean;
  onStatus: (action: StatusAction, extra?: Partial<StatusActionInput>) => void;
}) {
  const channel = state.officialChannel!;
  const simulated = mode === "demo" || channel.isSimulation;
  const shownStatus = displayStatus(state);
  const [showSubmit, setShowSubmit] = useState(false);
  const [reference, setReference] = useState("");
  const [channelName, setChannelName] = useState(channel.channelName);
  const canSubmitNow = state.status === "APPROVED" && !busy;
  const canResolve = (state.status === "USER_REPORTED_SUBMITTED" || shownStatus === "FOLLOW_UP_DUE") && !busy;

  return (
    <>
      <DockShell
        tone="teal"
        icon={<Send size={18} />}
        eyebrow={simulated ? "Simulated handoff · demo" : "Approved handoff · not a submission"}
        title={simulated ? `${channel.channelName} — simulated handoff ready` : `Ready to hand off to ${channel.channelName}`}
        testId="handoff-dock"
      >
        <p className="m-0 text-[14px] leading-relaxed text-soft">
          {simulated
            ? "Demonstration only: no real government website is opened and nothing is sent. In a live case, this button would open the official page in a new tab for you to paste your verified draft and submit yourself."
            : "Open the official page in a new tab, paste your verified draft and submit it yourself. FixSolution does not fill or submit official forms and cannot confirm that an agency receives anything."}
        </p>
        <ol className="m-0 mt-3 grid list-none gap-1.5 p-0 text-[13px] leading-relaxed text-soft">
          {channel.instructions.map((step, i) => (
            <li key={i} className="flex items-start gap-2">
              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border border-line bg-bg font-mono text-[10.5px] text-muted">{i + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {simulated ? (
            <button type="button" className="btn btn-primary" disabled title="Demo: opening real official sites is disabled">
              <ExternalLink aria-hidden size={15} /> Simulated: open {channel.channelName}
            </button>
          ) : (
            <a href={channel.url} target="_blank" rel="noopener noreferrer" className="btn btn-primary" data-testid="official-channel-link">
              <ExternalLink aria-hidden size={15} /> Open {channel.channelName} in a new tab
            </a>
          )}
          <span className="break-all font-mono text-[11px] text-muted">{channel.url}</span>
        </div>
      </DockShell>

      {state.approvals.length > 0 && (
        <div className="card px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <ProvenanceTag value="USER_CONFIRMED" />
            {state.approvals.map((a) => (
              <span key={a.id} className="tag">
                {a.decision === "approved" ? "Approved" : "Rejected"} · {formatDateTime(a.decidedAt)}
              </span>
            ))}
          </div>
          {state.approvals.some((a) => a.note) && (
            <p className="mt-1.5 mb-0 text-[12.5px] leading-relaxed text-muted">
              Your note: “{state.approvals.filter((a) => a.note).map((a) => a.note).join(" / ")}”
            </p>
          )}
        </div>
      )}

      {state.reference && (
        <div className="card px-3 py-3" data-testid="reference-card">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <ProvenanceTag value="USER_CONFIRMED" />
            <span className="tag tag-amber">User-reported — not agency-confirmed</span>
          </div>
          <div className="grid gap-1 text-[13px] leading-relaxed text-soft sm:grid-cols-3">
            <div>
              <div className="eyebrow">Reference number</div>
              <div className="font-mono text-[12.5px] text-ink">{state.reference.number ?? "Not provided"}</div>
            </div>
            <div>
              <div className="eyebrow">Channel</div>
              <div className="text-ink">{state.reference.channel ?? channel.channelName}</div>
            </div>
            <div>
              <div className="eyebrow">Date you recorded</div>
              <div className="text-ink">{formatDateTime(state.reference.submittedAt)}</div>
            </div>
          </div>
          <p className="mt-2 mb-0 text-[12.5px] leading-relaxed text-muted">
            You recorded this yourself. No authority has confirmed receipt and FixSolution has not sent anything.
          </p>
        </div>
      )}

      {canSubmitNow && (
        <div className="card px-3 py-3">
          {!showSubmit ? (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn-teal" onClick={() => setShowSubmit(true)} data-testid="i-submitted-button">
                <UserCheck aria-hidden size={15} /> I submitted it
              </button>
              <span className="text-[12.5px] leading-relaxed text-muted">
                Only click this after you have submitted the draft yourself on the official site. It records your own report, not agency confirmation.
              </span>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onStatus("user_reported_submitted", {
                  referenceNumber: reference.trim() || undefined,
                  officialChannel: channelName.trim() || undefined,
                });
                setShowSubmit(false);
              }}
              className="space-y-2.5"
            >
              <div className="text-[13px] font-semibold text-ink">Record your submission (user-reported)</div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <label htmlFor="ref-number" className="eyebrow mb-1 block">
                    Reference / acknowledgement number (optional)
                  </label>
                  <input
                    id="ref-number"
                    className="field"
                    value={reference}
                    maxLength={80}
                    disabled={busy}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="e.g. the number shown on the portal"
                  />
                </div>
                <div>
                  <label htmlFor="ref-channel" className="eyebrow mb-1 block">
                    Channel you used
                  </label>
                  <input
                    id="ref-channel"
                    className="field"
                    value={channelName}
                    maxLength={200}
                    disabled={busy}
                    onChange={(e) => setChannelName(e.target.value)}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  <CheckCircle2 aria-hidden size={15} /> Save as user-reported submitted
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowSubmit(false)} disabled={busy}>
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {canResolve && (
        <div className="card px-3 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-teal" disabled={busy} onClick={() => onStatus("user_reported_resolved")}>
              <CheckCircle2 aria-hidden size={15} /> It was resolved
            </button>
            <span className="text-[12.5px] leading-relaxed text-muted">Marks this as resolved <strong className="font-semibold text-soft">according to you</strong>. Keep any acknowledgement or closure message from the authority.</span>
          </div>
        </div>
      )}
    </>
  );
}

function FollowUpDock({
  state,
  mode,
  busy,
  onStatus,
}: {
  state: CaseState;
  mode: "live" | "demo";
  busy: boolean;
  onStatus: (action: StatusAction, extra?: Partial<StatusActionInput>) => void;
}) {
  const fu = state.followUp;
  const canSchedule =
    ["APPROVED", "USER_REPORTED_SUBMITTED", "ANALYSIS_COMPLETE"].includes(state.status) ||
    displayStatus(state) === "FOLLOW_UP_DUE";
  // A single load-time reference keeps render pure while the interval keeps "due" fresh.
  const [nowMs, setNowMs] = useState(SESSION_STARTED_AT);
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const [when, setWhen] = useState(() => defaultFollowUpWhen(SESSION_STARTED_AT));
  const [note, setNote] = useState("");
  const active = fu && fu.status === "scheduled";
  const due = active && new Date(fu.dueAt).getTime() <= nowMs;

  if (!active && !canSchedule) return null;

  return (
    <section className="card px-3 py-3" aria-label="Follow-up reminder" data-testid="followup-card">
      <div className="flex items-start gap-2.5">
        <CalendarClock aria-hidden size={16} className="mt-0.5 shrink-0 text-soft" />
        <div className="min-w-0 flex-1">
          <h3 className="m-0 text-[13.5px] font-semibold text-ink">Follow-up reminder</h3>
          <p className="mt-0.5 mb-0 text-[12.5px] leading-relaxed text-muted">
            A personal reminder kept in this case — not a legal deadline. Nothing is sent to any authority or contact.
            {mode === "demo" ? " Demo: the reminder is simulated on this device." : ""}
          </p>

          {active && fu && (
            <div className="mt-2.5 rounded-xl border border-line bg-bg/60 px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn("tag", due ? "tag-amber" : "")}>{due ? "Follow-up due" : "Scheduled"}</span>
                <span className="text-[13px] font-semibold text-ink">{formatDateTime(fu.dueAt)}</span>
              </div>
              <p className="mt-1 mb-0 text-[12.5px] leading-relaxed text-soft">{fu.note}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" className="btn btn-sm btn-teal" disabled={busy} onClick={() => onStatus("complete_follow_up")}>
                  <CheckCircle2 aria-hidden size={14} /> Mark follow-up done
                </button>
                {mode === "live" ? (
                  <a href={`/api/cases/${state.id}/follow-up.ics`} className="btn btn-sm" download>
                    <Download aria-hidden size={14} /> Add to calendar (.ics)
                  </a>
                ) : (
                  <span className="tag tag-amber">Demo: calendar download disabled</span>
                )}
              </div>
            </div>
          )}

          {canSchedule && !due && (
            <form
              className="mt-2.5 grid gap-2.5 sm:grid-cols-[minmax(0,220px)_minmax(0,1fr)_auto]"
              onSubmit={(e) => {
                e.preventDefault();
                const d = new Date(when);
                if (Number.isNaN(d.getTime())) return;
                onStatus("schedule_follow_up", {
                  followUpAt: d.toISOString(),
                  note: note.trim() || undefined,
                });
              }}
            >
              <div>
                <label htmlFor="followup-when" className="eyebrow mb-1 block">
                  {active ? "Reschedule for" : "Remind me on"}
                </label>
                <input
                  id="followup-when"
                  type="datetime-local"
                  className="field"
                  value={when}
                  min={localDateInput(nowMs)}
                  required
                  disabled={busy}
                  onChange={(e) => setWhen(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="followup-note" className="eyebrow mb-1 block">
                  Note (optional)
                </label>
                <input
                  id="followup-note"
                  className="field"
                  value={note}
                  maxLength={500}
                  disabled={busy}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Check the portal for a status update"
                />
              </div>
              <div className="flex items-end">
                <button type="submit" className="btn w-full sm:w-auto" disabled={busy}>
                  <Clock aria-hidden size={14} /> {active ? "Reschedule" : "Schedule"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}

/* ── Dock root ───────────────────────────────────────────────────────────── */

export function DecisionDock({
  state,
  mode,
  busy,
  canRun = false,
  runHint,
  onAnswer,
  onApproval,
  onEditDraft,
  onStatus,
  onRun,
}: DecisionDockProps) {
  const [editingDraft, setEditingDraft] = useState(false);
  const shownStatus = displayStatus(state);
  const isEmergency = state.status === "REFERRED_TO_EMERGENCY" || state.flags.includes("emergency_exit");
  const q = state.pendingQuestion;
  const approval = state.pendingApproval;
  const draft = state.draft;
  const draftBlocked = Boolean(draft && !draft.verification.passed);
  const showDraftEditor =
    !isEmergency &&
    draft !== null &&
    (editingDraft || draftBlocked) &&
    !q &&
    !approval;
  const canOfferEdit =
    !isEmergency && draft !== null && !showDraftEditor && !q && !approval && !["CLOSED_BY_USER", "USER_REPORTED_RESOLVED"].includes(state.status);
  const closed = state.status === "CLOSED_BY_USER";

  const hasOutcomeText = Boolean(state.summary || state.nextAction);
  const hasTracking = Boolean(state.officialChannel) || state.reference !== null || ["USER_REPORTED_SUBMITTED", "FOLLOW_UP_DUE", "APPROVED", "ANALYSIS_COMPLETE"].includes(state.status);

  return (
    <div className="space-y-3" aria-busy={busy}>
      {isEmergency && <EmergencyDock state={state} />}

      {!isEmergency && q && <QuestionDock key={q.id} question={q} busy={busy} onAnswer={onAnswer} />}

      {!isEmergency && !q && approval && (
        <ApprovalDock state={state} approval={approval} busy={busy} mode={mode} onApproval={onApproval} />
      )}

      {showDraftEditor && (
        <DraftEditor
          key={`${draft!.id}:${draft!.version}`}
          state={state}
          busy={busy}
          onEditDraft={(body) => {
            setEditingDraft(false);
            onEditDraft(body);
          }}
        />
      )}

      {canOfferEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-sm" onClick={() => setEditingDraft(true)} disabled={busy} data-testid="edit-draft-button">
            <PenLine aria-hidden size={14} /> Edit draft (version {draft!.version})
          </button>
          <span className="text-[12px] text-muted">Editing clears any earlier approval and re-runs claim verification.</span>
        </div>
      )}

      {!isEmergency && editingDraft && showDraftEditor && (
        <div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditingDraft(false)} disabled={busy}>
            <X aria-hidden size={14} /> Close editor without saving
          </button>
        </div>
      )}

      {!isEmergency && state.officialChannel && <HandoffDock state={state} mode={mode} busy={busy} onStatus={onStatus} />}

      {!isEmergency && (
        <FollowUpDock
          state={state}
          mode={mode}
          busy={busy}
          onStatus={onStatus}
        />
      )}

      {!isEmergency && !q && !approval && (hasOutcomeText || state.status === "PAUSED" || state.flags.includes("approval_rejected")) && (
        <section className="card px-4 py-3.5" aria-label="Outcome" data-testid="outcome-card">
          <div className="flex flex-wrap items-center gap-2">
            <span className="eyebrow">Where things stand</span>
            <span className="tag">{STATUS_LABEL[shownStatus]}</span>
            {state.flags.includes("approval_rejected") && <span className="tag tag-amber">Handoff rejected by you</span>}
          </div>
          {state.summary && <p className="mt-1.5 mb-0 text-[14px] leading-relaxed text-ink">{state.summary}</p>}
          {state.nextAction && (
            <p className="mt-1.5 mb-0 text-[13px] leading-relaxed text-soft">
              <span className="font-semibold text-ink">Next: </span>
              {state.nextAction}
            </p>
          )}
          {state.flags.includes("approval_rejected") && (
            <p className="mt-1.5 mb-0 text-[12.5px] leading-relaxed text-muted">
              You rejected the handoff for this draft. Nothing was sent. You can edit the draft to start a fresh verification and approval, or leave the case here.
            </p>
          )}
        </section>
      )}

      {!isEmergency && (
        <div className="flex flex-wrap items-center gap-2">
          {canRun && (
            <button type="button" className="btn btn-primary" onClick={onRun} disabled={busy} data-testid="run-button">
              <RefreshCw aria-hidden size={15} className={cn(busy && "animate-spin")} />
              {busy ? "Running…" : state.budget.steps === 0 ? "Run investigation" : "Continue investigation"}
            </button>
          )}
          {!canRun && runHint && !q && !approval && <span className="text-[12.5px] leading-relaxed text-muted">{runHint}</span>}
          {closed && (
            <button type="button" className="btn" onClick={() => onStatus("reopen")} disabled={busy}>
              <RefreshCw aria-hidden size={14} /> Reopen case
            </button>
          )}
          {["ANALYSIS_COMPLETE", "APPROVED", "USER_REPORTED_SUBMITTED", "USER_REPORTED_RESOLVED", "PAUSED"].includes(state.status) &&
            !state.officialChannel &&
            !busy && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => onStatus("close")}>
                Close case
              </button>
            )}
          {hasTracking && ["USER_REPORTED_SUBMITTED"].includes(state.status) && !busy && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => onStatus("close")}>
              Close case
            </button>
          )}
        </div>
      )}

      {isEmergency && (
        <p className="m-0 text-[12.5px] leading-relaxed text-muted">
          This case stays in emergency guidance. It cannot be continued, closed or used to request a handoff while immediate danger is indicated.
        </p>
      )}
    </div>
  );
}
