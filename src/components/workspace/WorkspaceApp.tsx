"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  FlaskConical,
  Info,
  Layers,
  ListChecks,
  LoaderCircle,
  Lock,
  Menu,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import type { AgentEvent, CaseRecord, CaseSummary, StatusActionInput } from "@/domain/schemas";
import { CaseHeader } from "@/components/CaseHeader";
import { DecisionDock, type StatusAction } from "@/components/DecisionDock";
import { Inspector, ProvenanceLegend } from "@/components/Inspector";
import { StatusPill } from "@/components/StatusPill";
import { DomainGlyph } from "@/components/DomainGlyph";
import { BrandLink } from "@/components/Brand";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Timeline, inspectorTabForEvent, type InspectorTab } from "@/components/Timeline";
import { IntakeSheet, type IntakeSubmission } from "@/components/workspace/IntakeSheet";
import { ProfilePanel } from "@/components/workspace/ProfilePanel";
import {
  apiFetch,
  ApiError,
  consumeNdjson,
  mergeEvents,
  type StreamStateLine,
} from "@/lib/client";
import type {
  CaseCreateResponse,
  CaseGetResponse,
  CaseListResponse,
  EvidenceUploadResponse,
  PublicUser,
  SessionResponse,
  StatusActionResponse,
} from "@/lib/api-types";
import { displayStatus } from "@/domain/state";
import { clientRunnable } from "@/lib/runnable";
import { cn, relativeTime } from "@/lib/utils";

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong. Please try again.";
}

interface BootData {
  session: SessionResponse;
  cases: CaseSummary[];
  deepLinked: CaseRecord | null;
}

/** Session + case list + optional deep link, fetched outside the component for use in async callbacks. */
async function loadBootData(): Promise<BootData> {
  const session = await apiFetch<SessionResponse>("/api/session");
  const res = await apiFetch<CaseListResponse>("/api/cases");
  let deepLinked: CaseRecord | null = null;
  const requested = new URLSearchParams(window.location.search).get("case");
  if (requested) {
    window.history.replaceState(null, "", window.location.pathname);
    if (res.cases.some((c) => c.id === requested)) {
      try {
        const r = await apiFetch<CaseGetResponse>(`/api/cases/${requested}`);
        deepLinked = r.case;
      } catch {
        /* the requested case is not available in this session; stay on intake */
      }
    }
  }
  return { session, cases: res.cases, deepLinked };
}


export function WorkspaceApp() {
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [view, setView] = useState<"intake" | "case">("intake");
  const [active, setActive] = useState<CaseRecord | null>(null);
  const [openBusy, setOpenBusy] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("findings");
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteActive, setConfirmDeleteActive] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeIdRef.current = active?.state.id ?? null;
  }, [active]);

  const refreshCases = useCallback(async () => {
    try {
      const res = await apiFetch<CaseListResponse>("/api/cases");
      setCases(res.cases);
    } catch {
      /* the case list is secondary; keep the last known list on transient errors */
    }
  }, []);

  const boot = useCallback(async () => {
    try {
      // Deep link from the safety page (and elsewhere): /workspace?case=<id> opens
      // that case if it belongs to this guest session. The query string is then
      // cleared so a later "New investigation" does not resurrect it on refresh.
      const data = await loadBootData();
      setSession(data.session);
      setCases(data.cases);
      if (data.deepLinked) {
        setActive(data.deepLinked);
        setView("case");
        setSelectedEventId(null);
        setInspectorTab(
          data.deepLinked.state.evidence.length > 0 ? "evidence" : data.deepLinked.state.draft ? "draft" : "findings",
        );
      }
    } catch (e) {
      setBootError(messageOf(e));
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadBootData().then(
      (data) => {
        if (cancelled) return;
        setSession(data.session);
        setCases(data.cases);
        if (data.deepLinked) {
          setActive(data.deepLinked);
          setView("case");
          setSelectedEventId(null);
          setInspectorTab(
            data.deepLinked.state.evidence.length > 0 ? "evidence" : data.deepLinked.state.draft ? "draft" : "findings",
          );
        }
        setBooting(false);
      },
      (e: unknown) => {
        if (cancelled) return;
        setBootError(messageOf(e));
        setBooting(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const reloadCase = useCallback(async (caseId: string, silent = false): Promise<boolean> => {
    try {
      const res = await apiFetch<CaseGetResponse>(`/api/cases/${caseId}`);
      setActive(res.case);
      return true;
    } catch (e) {
      if (!silent && e instanceof ApiError && e.status === 404) {
        setActive(null);
        setView("intake");
      }
      return false;
    }
  }, []);

  const openCase = useCallback(
    async (id: string) => {
      setError(null);
      setNotice(null);
      setOpenBusy(id);
      setDrawerOpen(false);
      try {
        const res = await apiFetch<CaseGetResponse>(`/api/cases/${id}`);
        setActive(res.case);
        setView("case");
        setSelectedEventId(null);
        setConfirmDeleteActive(false);
        setInspectorTab(res.case.state.evidence.length > 0 ? "evidence" : res.case.state.draft ? "draft" : "findings");
      } catch (e) {
        setError(messageOf(e));
      } finally {
        setOpenBusy(null);
      }
    },
    [],
  );

  const newInvestigation = useCallback(() => {
    if (busy) return;
    setActive(null);
    setView("intake");
    setError(null);
    setNotice(null);
    setDrawerOpen(false);
    setConfirmDeleteActive(false);
  }, [busy]);

  /** Consumes an NDJSON stream, merging events and the final state into the active case. */
  const consumeStream = useCallback(async (url: string, init: RequestInit, caseId: string): Promise<{ last: StreamStateLine | null; streamError: string | null }> => {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    let last: StreamStateLine | null = null;
    let streamError: string | null = null;
    const res = await fetch(url, { credentials: "same-origin", ...init, headers });
    await consumeNdjson(res, {
      onEvent: (event: AgentEvent) => {
        setActive((prev) =>
          prev && prev.state.id === caseId ? { ...prev, events: mergeEvents(prev.events, [event]) } : prev,
        );
      },
      onState: (line) => {
        last = line;
        setActive((prev) => {
          if (prev && prev.state.id === line.state.id) return { state: line.state, events: prev.events };
          if (activeIdRef.current && activeIdRef.current !== line.state.id) return prev;
          return { state: line.state, events: [] };
        });
      },
      onError: (line) => {
        streamError = line.message;
        setError(line.message);
      },
    });
    return { last, streamError };
  }, []);

  const streamRun = useCallback(
    async (url: string, init: RequestInit, caseId: string) => {
      setBusy(true);
      setError(null);
      try {
        const { streamError } = await consumeStream(url, init, caseId);
        if (streamError) await reloadCase(caseId, true);
      } catch (e) {
        setError(messageOf(e));
        await reloadCase(caseId, true);
      } finally {
        setBusy(false);
        await refreshCases();
      }
    },
    [consumeStream, refreshCases, reloadCase],
  );

  /* ── Intake / create ──────────────────────────────────────────────────── */

  const createCase = useCallback(
    async (submission: IntakeSubmission) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      setConfirmDeleteActive(false);
      let created: CaseRecord | null = null;
      try {
        setStage("Creating the case…");
        const res = await apiFetch<CaseCreateResponse>("/api/cases", {
          method: "POST",
          body: JSON.stringify(submission.input),
        });
        created = res.case;
        activeIdRef.current = res.case.state.id;
        setActive(res.case);
        setView("case");
        setSelectedEventId(null);
        setInspectorTab(submission.uploads.length > 0 ? "evidence" : "findings");

        // Optional display name is saved to the guest profile, separate from the case.
        const wantedName = submission.displayName.trim();
        if (wantedName && wantedName !== (session?.user.displayName ?? "")) {
          try {
            const r = await apiFetch<{ user: PublicUser | null }>("/api/session", {
              method: "PATCH",
              body: JSON.stringify({ displayName: wantedName }),
            });
            if (r.user) setSession((prev) => (prev ? { ...prev, user: r.user! } : prev));
          } catch {
            /* non-fatal: the case itself was created */
          }
        }

        const uploadErrors: string[] = [];
        for (const upload of submission.uploads) {
          setStage(`Uploading ${upload.file.name}…`);
          try {
            const form = new FormData();
            form.append("file", upload.file, upload.file.name);
            form.append("role", upload.role);
            form.append("consent", "true");
            const up = await apiFetch<EvidenceUploadResponse>(`/api/cases/${res.case.state.id}/evidence`, {
              method: "POST",
              body: form,
            });
            const nextState = up.case.state;
            setActive((prev) => (prev && prev.state.id === nextState.id ? { ...prev, state: nextState } : prev));
          } catch (e) {
            uploadErrors.push(`${upload.file.name}: ${messageOf(e)}`);
          }
        }

        setStage("Agent running — streaming each real step…");
        await refreshCases();
        await consumeStream(`/api/cases/${res.case.state.id}/run`, { method: "POST", body: "{}" }, res.case.state.id).then(
          async ({ streamError }) => {
            if (streamError) await reloadCase(res!.case.state.id, true);
          },
        );
        if (uploadErrors.length > 0) {
          setNotice(`The case ran, but some attachments were not added: ${uploadErrors.join(" · ")}`);
        }
      } catch (e) {
        setError(messageOf(e));
        if (created) await reloadCase(created.state.id, true);
        else setView("intake");
      } finally {
        setBusy(false);
        setStage(null);
        await refreshCases();
      }
    },
    [consumeStream, refreshCases, reloadCase, session],
  );

  /* ── Case actions ─────────────────────────────────────────────────────── */

  const handleAnswer = useCallback(
    (answer: string) => {
      const id = activeIdRef.current;
      if (!id || busy) return;
      void streamRun(`/api/cases/${id}/respond`, { method: "POST", body: JSON.stringify({ answer }) }, id);
    },
    [busy, streamRun],
  );

  const handleApproval = useCallback(
    (decision: "approve" | "reject", note?: string) => {
      const id = activeIdRef.current;
      if (!id || busy) return;
      void streamRun(
        `/api/cases/${id}/approval`,
        { method: "POST", body: JSON.stringify({ decision, ...(note ? { note } : {}) }) },
        id,
      );
    },
    [busy, streamRun],
  );

  const handleEditDraft = useCallback(
    async (body: string) => {
      const id = activeIdRef.current;
      if (!id || busy) return;
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const { last, streamError } = await consumeStream(`/api/cases/${id}/draft`, { method: "PATCH", body: JSON.stringify({ body }) }, id);
        if (streamError) {
          await reloadCase(id, true);
        } else if (last?.notRunReason) {
          setNotice(`Draft saved, but not run: ${last.notRunReason}`);
        }
      } catch (e) {
        setError(messageOf(e));
        await reloadCase(id, true);
      } finally {
        setBusy(false);
        await refreshCases();
      }
    },
    [busy, consumeStream, refreshCases, reloadCase],
  );

  const handleStatus = useCallback(
    async (action: StatusAction, extra?: Partial<StatusActionInput>) => {
      const id = activeIdRef.current;
      if (!id || busy) return;
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const res = await apiFetch<StatusActionResponse>(`/api/cases/${id}/status`, {
          method: "POST",
          body: JSON.stringify({ action, ...(extra ?? {}) }),
        });
        setActive((prev) => ({
          state: res.case.state,
          events: mergeEvents(prev && prev.state.id === res.case.state.id ? prev.events : [], res.case.events),
        }));
        if ((action === "reopen" || action === "complete_follow_up") && res.runnable) {
          await consumeStream(`/api/cases/${id}/run`, { method: "POST", body: "{}" }, id).then(async ({ streamError }) => {
            if (streamError) await reloadCase(id, true);
          });
        } else if (action === "reopen" && !res.runnable && res.notRunnableReason) {
          setNotice(`Case reopened. ${res.notRunnableReason}`);
        } else if (action === "reopen") {
          setNotice("Case reopened. Run the investigation to continue.");
        }
      } catch (e) {
        setError(messageOf(e));
        await reloadCase(id, true);
      } finally {
        setBusy(false);
        await refreshCases();
      }
    },
    [busy, consumeStream, refreshCases, reloadCase],
  );

  const handleRun = useCallback(() => {
    const id = activeIdRef.current;
    if (!id || busy) return;
    void streamRun(`/api/cases/${id}/run`, { method: "POST", body: "{}" }, id);
  }, [busy, streamRun]);

  const deleteCase = useCallback(
    async (id: string) => {
      setDeletingId(id);
      setError(null);
      setNotice(null);
      try {
        await apiFetch<{ ok: true }>(`/api/cases/${id}`, { method: "DELETE" });
        if (activeIdRef.current === id) {
          setActive(null);
          setView("intake");
        }
        setConfirmDeleteId(null);
        setConfirmDeleteActive(false);
        setNotice("Case deleted — its timeline, draft, attachments and approvals are removed.");
        await refreshCases();
      } catch (e) {
        setError(messageOf(e));
      } finally {
        setDeletingId(null);
      }
    },
    [refreshCases],
  );

  const handleSelectEvent = useCallback((event: AgentEvent) => {
    setSelectedEventId(event.id);
    const tab = inspectorTabForEvent(event);
    if (tab) setInspectorTab(tab);
  }, []);

  const handleUserChange = useCallback((user: PublicUser) => {
    setSession((prev) => (prev ? { ...prev, user } : prev));
  }, []);

  const handleDataDeleted = useCallback(() => {
    setProfileOpen(false);
    setActive(null);
    setCases([]);
    setView("intake");
    setNotice("All cases and session data were deleted.");
    setBooting(true);
    setBootError(null);
    void boot();
  }, [boot]);

  const activeState = active?.state ?? null;
  const runnable = activeState ? clientRunnable(activeState) : { ok: false as const, reason: "" };

  /* ── Sidebar ──────────────────────────────────────────────────────────── */

  const sidebar = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
        <BrandLink />
        <button
          type="button"
          className="btn btn-sm btn-ghost px-2 lg:hidden"
          onClick={() => setDrawerOpen(false)}
          aria-label="Close menu"
        >
          <X aria-hidden size={17} />
        </button>
      </div>

      <div className="px-4">
        <button type="button" className="btn btn-primary w-full" onClick={newInvestigation} disabled={busy} data-testid="new-investigation">
          <Plus aria-hidden size={16} /> New investigation
        </button>
      </div>

      <nav aria-label="Other surfaces" className="mt-3 grid grid-cols-2 gap-1.5 px-4">
        <Link href="/safety" className="btn btn-sm justify-start border-red/35 text-red hover:bg-[var(--red-soft)]">
          <ShieldAlert aria-hidden size={14} /> Safety · 112
        </Link>
        <Link href="/demo" className="btn btn-sm justify-start">
          <FlaskConical aria-hidden size={14} /> Demo
        </Link>
        <Link href="/evaluation" className="btn btn-sm justify-start">
          <Activity aria-hidden size={14} /> Evaluation
        </Link>
        <Link href="/review" className="btn btn-sm justify-start">
          <ListChecks aria-hidden size={14} /> Review queue
        </Link>
      </nav>

      <div className="mt-5 flex min-h-0 flex-1 flex-col">
        <div className="flex items-center justify-between px-4 pb-1.5">
          <h2 className="eyebrow m-0">Case memory</h2>
          <span className="font-mono text-[10.5px] text-muted">{cases.length}</span>
        </div>
        <div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
          {cases.length === 0 ? (
            <p className="mx-1.5 rounded-xl border border-dashed border-line px-3 py-4 text-[12.5px] leading-relaxed text-muted">
              No cases yet. Investigations you start in this browser appear here; only this guest session can see them.
            </p>
          ) : (
            <ul className="m-0 grid list-none gap-1 p-0">
              {cases.map((c) => {
                const isActive = active?.state.id === c.id && view === "case";
                const shown = displayStatus({ status: c.status, followUp: null });
                const confirming = confirmDeleteId === c.id;
                return (
                  <li key={c.id}>
                    <div
                      className={cn(
                        "rounded-xl border transition-colors",
                        isActive ? "border-line-strong bg-surface2" : "border-transparent hover:bg-surface",
                      )}
                    >
                      <div className="flex items-start gap-1">
                        <button
                          type="button"
                          onClick={() => void openCase(c.id)}
                          disabled={openBusy !== null && openBusy !== c.id}
                          aria-current={isActive ? "true" : undefined}
                          className="min-w-0 flex-1 rounded-xl px-2.5 py-2 text-left"
                        >
                          <span className="flex items-start gap-2">
                            <span className="mt-0.5">
                              <DomainGlyph domain={c.domain} size={15} />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="line-clamp-2 block text-[13px] font-semibold leading-snug text-ink">{c.title}</span>
                              <span className="mt-1 flex flex-wrap items-center gap-1.5">
                                <StatusPill status={shown} />
                                <span className="font-mono text-[10px] text-muted">{relativeTime(c.updatedAt)}</span>
                                {c.isDemo && <span className="tag tag-amber">demo</span>}
                              </span>
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost mt-1 shrink-0 px-1.5"
                          aria-label={`Delete case: ${c.title}`}
                          disabled={busy || deletingId !== null}
                          onClick={() => setConfirmDeleteId(confirming ? null : c.id)}
                        >
                          {openBusy === c.id ? <LoaderCircle aria-hidden size={14} className="animate-spin" /> : <Trash2 aria-hidden size={14} />}
                        </button>
                      </div>
                      {confirming && (
                        <div className="flex flex-wrap items-center gap-2 border-t border-line px-2.5 py-2 text-[12px] text-soft">
                          <span className="min-w-0 flex-1">Delete this case and its attachments?</span>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            disabled={deletingId === c.id}
                            onClick={() => void deleteCase(c.id)}
                          >
                            {deletingId === c.id ? "Deleting…" : "Delete"}
                          </button>
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmDeleteId(null)} disabled={deletingId === c.id}>
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <div className="border-t border-line px-4 py-3">
        <button
          type="button"
          className="btn w-full justify-between"
          onClick={() => {
            setProfileOpen(true);
            setDrawerOpen(false);
          }}
          data-testid="open-profile"
        >
          <span className="inline-flex items-center gap-2">
            <Lock aria-hidden size={14} />
            <span className="max-w-[150px] truncate">{session?.user.displayName ?? "Guest session"}</span>
          </span>
          <span className="font-mono text-[10.5px] text-muted">Profile &amp; privacy</span>
        </button>
        <p className="mt-2 mb-0 text-[11px] leading-relaxed text-muted">
          {session?.user.phoneVerified ? "Phone check: mock, completed · " : ""}
          {session?.capabilities.ephemeralStorage
            ? "Storage: in-memory (ephemeral) — lost on server restart."
            : "Storage: server-side case store."}
          {session && !session.capabilities.geminiPlanner ? " AI planner: local policy." : ""}
          {session && !session.capabilities.geminiPerception ? " Photo AI: not configured." : ""}
        </p>
      </div>
    </div>
  );

  /* ── Render ───────────────────────────────────────────────────────────── */

  return (
    <div className="min-h-screen bg-bg lg:grid lg:grid-cols-[300px_minmax(0,1fr)]">
      <a href="#workspace-main" className="skip-link">
        Skip to main content
      </a>

      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen border-r border-line bg-bg-elev lg:block" aria-label="Workspace sidebar">
        {sidebar}
      </aside>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="presentation">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setDrawerOpen(false)} aria-hidden />
          <div className="absolute inset-y-0 left-0 w-[min(320px,88vw)] border-r border-line bg-bg-elev shadow-[var(--shadow)]" role="dialog" aria-modal="true" aria-label="Workspace menu">
            {sidebar}
          </div>
        </div>
      )}

      <div className="min-w-0">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-bg/90 px-3 backdrop-blur lg:hidden">
          <button type="button" className="btn btn-sm btn-ghost px-2" onClick={() => setDrawerOpen(true)} aria-label="Open workspace menu">
            <Menu aria-hidden size={18} />
          </button>
          <BrandLink />
          <span className="flex-1" />
          <Link href="/safety#emergency" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-red/45 bg-[var(--red-soft)] px-2.5 text-[12.5px] font-semibold text-red">
            <ShieldAlert aria-hidden size={14} /> 112
          </Link>
          <ThemeToggle />
        </header>

        <main id="workspace-main" tabIndex={-1} className="mx-auto w-full max-w-[1500px] px-3 py-4 outline-none sm:px-5 lg:px-7 lg:py-6">
          {booting && !session ? (
            <div className="panel grid min-h-[320px] place-items-center px-6 py-16 text-center" role="status" aria-live="polite">
              <div>
                <LoaderCircle aria-hidden size={22} className="mx-auto animate-spin text-accent" />
                <p className="mt-3 mb-0 text-[14px] font-semibold text-ink">Opening your guest workspace…</p>
                <p className="mt-1 mb-0 text-[12.5px] text-muted">Checking the session cookie and case store.</p>
              </div>
            </div>
          ) : bootError ? (
            <div className="panel px-5 py-8 text-center sm:px-8">
              <div className="eyebrow mb-1.5">Workspace unavailable</div>
              <h1 className="display m-0 text-[30px] text-ink">The workspace could not be loaded</h1>
              <p role="alert" className="mx-auto mt-2 mb-4 max-w-[60ch] text-[14px] leading-relaxed text-soft">{bootError}</p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setBooting(true);
                  setBootError(null);
                  void boot();
                }}
              >
                <RefreshCw aria-hidden size={15} /> Try again
              </button>
              <p className="mt-4 mb-0 text-[12.5px] text-muted">
                In an emergency, call <a href="tel:112" className="link">112</a> or <a href="tel:181" className="link">181</a> — no app needed.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {(error || notice) && (
                <div className="space-y-2">
                  {error && (
                    <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-amber/50 bg-[var(--amber-soft)] px-3.5 py-3 text-[13px] leading-relaxed text-soft">
                      <Info aria-hidden size={15} className="mt-0.5 shrink-0 text-amber" />
                      <div className="min-w-0 flex-1">
                        <p className="m-0">{error}</p>
                        {view === "case" && activeState && (
                          <button type="button" className="btn btn-sm mt-2" onClick={() => void reloadCase(activeState.id)} disabled={busy}>
                            <RefreshCw aria-hidden size={13} /> Reload the case
                          </button>
                        )}
                      </div>
                      <button type="button" className="btn btn-sm btn-ghost px-1.5" onClick={() => setError(null)} aria-label="Dismiss error">
                        <X aria-hidden size={14} />
                      </button>
                    </div>
                  )}
                  {notice && (
                    <div role="status" className="flex items-start gap-2.5 rounded-xl border border-line bg-elev px-3.5 py-2.5 text-[13px] leading-relaxed text-soft">
                      <Info aria-hidden size={15} className="mt-0.5 shrink-0 text-teal" />
                      <p className="m-0 min-w-0 flex-1">{notice}</p>
                      <button type="button" className="btn btn-sm btn-ghost px-1.5" onClick={() => setNotice(null)} aria-label="Dismiss notice">
                        <X aria-hidden size={14} />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {view === "case" && active && activeState ? (
                <>
                  <CaseHeader state={activeState} mode="live" busy={busy}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void reloadCase(activeState.id)}
                      disabled={busy}
                      aria-label="Reload this case from the server"
                      title="Reload this case from the server"
                    >
                      <RefreshCw aria-hidden size={14} />
                    </button>
                    {!confirmDeleteActive ? (
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirmDeleteActive(true)} disabled={busy} data-testid="delete-case">
                        <Trash2 aria-hidden size={14} /> Delete case
                      </button>
                    ) : (
                      <span className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-line bg-elev px-2.5 py-1.5 text-[12.5px] text-soft">
                        Delete this case and its attachments?
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => void deleteCase(activeState.id)}
                          disabled={deletingId === activeState.id}
                          data-testid="delete-case-confirm"
                        >
                          {deletingId === activeState.id ? "Deleting…" : "Yes, delete"}
                        </button>
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmDeleteActive(false)} disabled={deletingId === activeState.id}>
                          Cancel
                        </button>
                      </span>
                    )}
                  </CaseHeader>

                  <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
                    <div className="min-w-0 space-y-4">
                      <DecisionDock
                        state={activeState}
                        mode="live"
                        busy={busy}
                        canRun={runnable.ok && !busy}
                        runHint={runnable.ok ? undefined : runnable.reason}
                        onAnswer={handleAnswer}
                        onApproval={handleApproval}
                        onEditDraft={(body) => void handleEditDraft(body)}
                        onStatus={(action, extra) => void handleStatus(action, extra)}
                        onRun={handleRun}
                      />
                      <section aria-label="Mission timeline panel" className="panel px-3 py-4 sm:px-4">
                        <Timeline events={active.events} busy={busy} selectedId={selectedEventId} onSelect={handleSelectEvent} />
                      </section>
                    </div>
                    <div className="min-w-0 space-y-3 xl:sticky xl:top-4">
                      <Inspector state={activeState} events={active.events} activeTab={inspectorTab} onTabChange={setInspectorTab} mode="live" />
                      <ProvenanceLegend />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <IntakeSheet
                    busy={busy}
                    stage={stage}
                    error={null}
                    defaultDisplayName={session?.user.displayName ?? null}
                    onClearError={() => setError(null)}
                    onCreate={(submission) => void createCase(submission)}
                  />

                  <section aria-label="What FixSolution does and does not do" className="grid gap-3 md:grid-cols-3">
                    {[
                      {
                        Icon: Search,
                        title: "It investigates, step by step",
                        body: "A bounded agent chooses tools from a fixed registry: classify, check urgency wording, read a photo or label, check location coverage, look up registries. Each step, argument and observation is on the timeline.",
                      },
                      {
                        Icon: Layers,
                        title: "It shows what is checked — and what is not",
                        body: "Labels say who provided or produced each finding. A legal record appears only after it passes the registry gate, and it is still marked not human-reviewed. Missing or unverified sources are withheld, not filled in.",
                      },
                      {
                        Icon: Send,
                        title: "It never submits for you",
                        body: "You approve the exact channel, URL and draft first. Approving only unlocks a link and a copy-ready draft; you submit it yourself. “Submitted” and “resolved” are always your own reports.",
                      },
                    ].map(({ Icon, title, body }) => (
                      <div key={title} className="card px-4 py-3.5">
                        <Icon aria-hidden size={17} className="text-accent" />
                        <h2 className="mt-2 mb-1 text-[14px] font-semibold leading-snug text-ink">{title}</h2>
                        <p className="m-0 text-[12.5px] leading-relaxed text-soft">{body}</p>
                      </div>
                    ))}
                  </section>

                  <section aria-label="Where to start" className="card flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <FlaskConical aria-hidden size={17} className="mt-0.5 shrink-0 text-soft" />
                      <p className="m-0 max-w-[78ch] text-[13px] leading-relaxed text-soft">
                        Want to see the whole path first? The reference demo runs four fictional scenarios with simulated actions, and never touches real cases.{" "}
                        <Link href="/demo" className="link font-semibold">
                          Open the demo
                        </Link>
                        .
                      </p>
                    </div>
                    <Link href="/demo" className="btn btn-sm shrink-0">
                      View demo scenarios <ArrowRight aria-hidden size={14} />
                    </Link>
                  </section>
                </>
              )}
            </div>
          )}
        </main>
      </div>

      {profileOpen && session && (
        <ProfilePanel
          session={session}
          onClose={() => setProfileOpen(false)}
          onUserChange={handleUserChange}
          onDataDeleted={handleDataDeleted}
        />
      )}
    </div>
  );
}
