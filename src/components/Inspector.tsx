"use client";

import { useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Camera,
  CheckCircle2,
  ExternalLink,
  FileText,
  Info,
  Link2,
  LoaderCircle,
  MapPin,
  ScanText,
  ShieldAlert,
} from "lucide-react";
import { apiFetch } from "@/lib/client";
import type { EvidenceLinkResponse } from "@/lib/api-types";
import {
  PROVENANCE_LABEL,
  SOURCE_STATUS_LABEL,
  type SourceStatus,
} from "@/domain/constants";
import type { AgentEvent, CaseState, EvidenceItem, LegalMatch, AuthorityMatch, FoodAnalysis } from "@/domain/schemas";
import type { InspectorTab } from "@/components/Timeline";
import { formatDate, formatDateTime, formatPercent, safeHostname, cn } from "@/lib/utils";
import { ProvenanceTag } from "./ProvenanceTag";

const ELIGIBLE_STATUSES: SourceStatus[] = ["SOURCE_OPENED", "HUMAN_REVIEWED", "CURRENT_STATUS_CHECKED"];

const TABS: Array<{ id: InspectorTab; label: string }> = [
  { id: "evidence", label: "Evidence" },
  { id: "findings", label: "Findings" },
  { id: "sources", label: "Sources" },
  { id: "draft", label: "Draft" },
  { id: "log", label: "Case log" },
];

const FIELD_LABELS: Array<[string, string]> = [
  ["productName", "Product name"],
  ["brand", "Brand"],
  ["ingredientsText", "Ingredients"],
  ["allergensText", "Allergen information"],
  ["nutritionText", "Nutrition information"],
  ["netQuantity", "Net quantity"],
  ["fssaiLicence", "FSSAI licence number"],
  ["batch", "Batch / lot"],
  ["dateMark", "Date mark"],
  ["claimsText", "Claims"],
];

const BASIS_LABEL: Record<string, string> = {
  user_fact: "Recorded fact from you",
  user_assertion: "Your allegation, attributed to you",
  official_source: "Registry / official source record",
  system_note: "System note",
  ocr_extracted: "Read from label or document",
};

function EmptyLine({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-line px-3 py-4 text-[13px] leading-relaxed text-muted">{children}</p>;
}

function Confidence({ value }: { value: number }) {
  const tone = value >= 0.8 ? "bg-teal" : "bg-amber";
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-soft">
      <span aria-hidden className="h-1.5 w-12 overflow-hidden rounded-full bg-surface3">
        <span className={cn("block h-full rounded-full", tone)} style={{ width: `${Math.max(4, Math.round(value * 100))}%` }} />
      </span>
      {formatPercent(value)}
    </span>
  );
}

function statusTagClass(status: SourceStatus): string {
  if (ELIGIBLE_STATUSES.includes(status)) return "tag-teal";
  if (status === "UNVERIFIED" || status === "STALE" || status === "SUPERSEDED") return "tag-amber";
  return "";
}

/* ── Evidence ─────────────────────────────────────────────────────────────── */

/**
 * Mints a short-lived HMAC-signed URL from the owner-only link endpoint and
 * opens it. Raw storage keys never reach the browser; links expire in 5 min.
 */
function SignedEvidenceLink({ caseId, itemId }: { caseId: string; itemId: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [expiresMinutes, setExpiresMinutes] = useState<number | null>(null);

  async function open() {
    setBusy(true);
    setErr(null);
    try {
      const res = await apiFetch<EvidenceLinkResponse>(
        `/api/cases/${encodeURIComponent(caseId)}/evidence/${encodeURIComponent(itemId)}/link`,
        { method: "POST", body: "{}" },
      );
      const seconds = Math.max(1, Math.round((new Date(res.expiresAt).getTime() - Date.now()) / 1000));
      setExpiresMinutes(Math.max(1, Math.round(seconds / 60)));
      window.open(res.url, "_blank", "noopener,noreferrer");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The signed link could not be created.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line bg-surface/40 px-3 py-2.5">
      <button type="button" className="btn btn-sm" onClick={() => void open()} disabled={busy} data-testid={`evidence-link-${itemId}`}>
        {busy ? <LoaderCircle aria-hidden size={13} className="animate-spin" /> : <Link2 aria-hidden size={13} />}
        {busy ? "Signing…" : "Open with signed link"}
      </button>
      <span className="min-w-0 flex-1 font-mono text-[10.5px] leading-relaxed text-muted">
        {expiresMinutes !== null
          ? `Signed link opened · expires in ~${expiresMinutes} min · private file, not public storage`
          : "Signed, expiring 5-minute URL — private file, not public storage."}
      </span>
      {err && (
        <span role="alert" className="w-full text-[12px] leading-relaxed text-amber">
          {err}
        </span>
      )}
    </div>
  );
}

function EvidenceCard({ item, state, mode }: { item: EvidenceItem; state: CaseState; mode: "live" | "demo" }) {
  const src = item.previewDataUrl ?? (mode === "live" ? `/api/cases/${state.id}/evidence/${item.id}` : null);
  const analysis = item.analysis;
  const statusLabel =
    item.status === "analyzed"
      ? "Analyzed"
      : item.status === "needs_confirmation"
        ? "Needs your confirmation"
        : item.status === "unavailable"
          ? "Not analyzed — unavailable"
          : "Uploaded — not analyzed yet";

  return (
    <article className="card overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line px-3 py-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-surface2 text-soft" aria-hidden>
          {item.role === "photo" ? <Camera size={16} /> : <ScanText size={16} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-ink" title={item.fileName}>
            {item.fileName}
          </div>
          <div className="font-mono text-[10.5px] text-muted">
            {item.role} · {item.mimeType} · {(item.sizeBytes / 1024).toFixed(1)} KB
          </div>
        </div>
        <span className={cn("tag", item.status === "needs_confirmation" ? "tag-amber" : item.status === "analyzed" ? "" : "")}>
          {statusLabel}
        </span>
      </div>

      {src && (
        <div className="border-b border-line bg-surface px-3 py-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={`${item.role === "label" ? "Label" : "Evidence"} preview for ${item.fileName}`}
            className="max-h-52 w-auto max-w-full rounded-lg border border-line object-contain"
          />
          {mode === "demo" && (
            <p className="mt-1.5 font-mono text-[10.5px] text-muted">Fictional demo image — not a real photograph or label.</p>
          )}
        </div>
      )}

      {item.role === "document" && !analysis && (
        <p className="px-3 py-3 text-[13px] leading-relaxed text-soft">
          Documents are stored, but this build does not extract text from PDFs. Type the relevant text in the workspace if it is needed for analysis.
        </p>
      )}

      {analysis?.kind === "photo" && (
        <div className="space-y-2.5 px-3 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="tag tag-accent">Image analysis · {analysis.provider === "fixture" ? "demo fixture" : "Gemini"}</span>
            <span className="tag">AI-analyzed — not a site inspection</span>
          </div>
          <p className="text-[13px] leading-relaxed text-ink">{analysis.summary}</p>
          {analysis.observableFeatures.length > 0 && (
            <div>
              <div className="eyebrow mb-1">Observable features</div>
              <ul className="m-0 list-disc space-y-1 pl-5 text-[12.5px] leading-relaxed text-soft">
                {analysis.observableFeatures.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>
          )}
          {analysis.safetyObservations.length > 0 && (
            <div className="rounded-lg border border-amber/40 bg-[var(--amber-soft)] px-2.5 py-2 text-[12.5px] leading-relaxed text-soft">
              <div className="mb-0.5 inline-flex items-center gap-1.5 font-semibold text-amber">
                <ShieldAlert aria-hidden size={13} /> Safety observations
              </div>
              <ul className="m-0 list-disc space-y-1 pl-5">
                {analysis.safetyObservations.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>
          )}
          {analysis.possibleCategory && (
            <p className="text-[12.5px] text-soft">
              Possible category: <span className="font-mono text-[11.5px]">{analysis.possibleCategory}</span> · confidence {formatPercent(analysis.confidence)}
            </p>
          )}
          {analysis.caveats.length > 0 && (
            <ul className="m-0 list-disc space-y-1 pl-5 text-[12.5px] leading-relaxed text-muted">
              {analysis.caveats.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {analysis?.kind === "label" && (
        <div className="space-y-3 px-3 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="tag tag-accent">
              Label text · {analysis.provider === "fixture" ? "demo fixture" : analysis.provider === "typed_text" ? "typed by you" : "Gemini"}
            </span>
            <span className="tag">OCR-extracted text may be misread</span>
          </div>
          {analysis.warnings.length > 0 && (
            <div className="rounded-lg border border-amber/40 bg-[var(--amber-soft)] px-2.5 py-2 text-[12.5px] leading-relaxed text-soft">
              <div className="mb-0.5 inline-flex items-center gap-1.5 font-semibold text-amber">
                <AlertTriangle aria-hidden size={13} /> Extraction warnings
              </div>
              <ul className="m-0 list-disc space-y-1 pl-5">
                {analysis.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}
          <dl className="grid gap-1.5">
            {FIELD_LABELS.map(([key, label]) => {
              const value = (analysis.fields as Record<string, string | null>)[key];
              const conf = analysis.fieldConfidence[key];
              const uncertain = analysis.uncertainFields.includes(key) || (typeof conf === "number" && conf < 0.8 && Boolean(value));
              return (
                <div key={key} className={cn("rounded-lg border px-2.5 py-1.5", uncertain ? "border-amber/40 bg-[var(--amber-soft)]" : "border-line bg-surface")}>
                  <dt className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">{label}</span>
                    {typeof conf === "number" && <Confidence value={conf} />}
                  </dt>
                  <dd className="mt-0.5 break-words text-[13px] leading-relaxed text-soft">
                    {value ?? <span className="text-muted">Not found on the label</span>}
                    {uncertain && value && <span className="ml-1.5 font-mono text-[10.5px] text-amber">low confidence — confirm</span>}
                  </dd>
                </div>
              );
            })}
          </dl>
          <details className="rounded-lg border border-line bg-surface px-2.5 py-2">
            <summary className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted">Raw extracted text</summary>
            <pre className="thin-scroll mt-2 overflow-x-auto whitespace-pre-wrap break-words font-mono text-[11.5px] leading-relaxed text-soft">{analysis.rawText}</pre>
          </details>
        </div>
      )}

      {item.status === "unavailable" && !analysis && (
        <p className="px-3 py-3 text-[13px] leading-relaxed text-soft">
          This attachment was not analyzed. Image perception is not configured in this environment, or the file could not be read. Type the relevant text in the workspace instead.
        </p>
      )}

      {mode === "live" && !item.previewDataUrl && <SignedEvidenceLink caseId={state.id} itemId={item.id} />}
    </article>
  );
}

/* ── Food analysis summary ───────────────────────────────────────────────── */

function additiveStatusTone(status: string): string {
  if (status === "known") return "tag-teal";
  if (status === "needs_confirmation" || status === "ambiguous") return "tag-amber";
  return "";
}

function FoodSummary({ food }: { food: FoodAnalysis }) {
  return (
    <section className="card space-y-3 px-3 py-3" aria-label="Food label analysis">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-[13px] font-semibold text-ink">Label reading &amp; additive reference</h3>
        <span className="tag">Bootstrap reference table — not a safety verdict</span>
      </div>
      {(food.productName || food.brand) && (
        <p className="text-[13px] text-soft">
          {food.brand ? <span className="text-muted">{food.brand} — </span> : null}
          <span className="font-semibold text-ink">{food.productName ?? "Product name not read"}</span>
        </p>
      )}
      {food.confirmationNeeded && (
        <p className="rounded-lg border border-amber/40 bg-[var(--amber-soft)] px-2.5 py-2 text-[12.5px] leading-relaxed text-soft">
          <strong className="font-semibold text-amber">Your confirmation is needed.</strong> A code on the label was read with low confidence. Interpretations wait until you confirm the exact printed text.
        </p>
      )}
      <div>
        <div className="eyebrow mb-1">Additive codes read</div>
        {food.additiveChecks.length === 0 ? (
          <p className="text-[13px] text-muted">No additive codes (INS / E numbers) were found in the text read so far.</p>
        ) : (
          <ul className="m-0 grid list-none gap-2 p-0">
            {food.additiveChecks.map((c, i) => (
              <li key={i} className="rounded-lg border border-line bg-surface px-2.5 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[12.5px] font-semibold text-ink">{c.codeNormalized ?? c.codeRaw}</span>
                  <span className={cn("tag", additiveStatusTone(c.status))}>
                    {c.status === "known"
                      ? "Known in bootstrap table"
                      : c.status === "unknown"
                        ? "Unknown code — not in table"
                        : c.status === "ambiguous"
                          ? "Ambiguous reading"
                          : "Needs your confirmation"}
                  </span>
                  {c.confidence !== null && <Confidence value={c.confidence} />}
                </div>
                {c.status === "needs_confirmation" && (
                  <p className="mt-1 text-[12.5px] leading-relaxed text-amber">This reading is a guess from unclear text and has not been interpreted or cited.</p>
                )}
                {c.status === "known" && (
                  <div className="mt-1 space-y-0.5 text-[12.5px] leading-relaxed text-soft">
                    <p className="m-0">
                      <span className="font-semibold text-ink">{c.name}</span> — {c.className}. {c.plainLanguage}
                    </p>
                    {c.regulatoryNote && <p className="m-0 text-muted">{c.regulatoryNote}</p>}
                    <p className="m-0 font-mono text-[10.5px] text-muted">
                      Reference: {c.sourceId ?? "bootstrap table"} · permitted use depends on food category, conditions and maximum level — check the current FSSAI regulation.
                    </p>
                  </div>
                )}
                {c.status === "unknown" && (
                  <p className="mt-1 text-[12.5px] leading-relaxed text-soft">
                    This code is not in the small bootstrap table. That does not mean it is prohibited — the table is incomplete.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {food.flags.length > 0 && (
        <ul className="m-0 grid list-none gap-1.5 p-0">
          {food.flags.map((f, i) => (
            <li key={i} className={cn("rounded-lg border px-2.5 py-1.5 text-[12.5px] leading-relaxed", f.severity === "attention" ? "border-amber/40 bg-[var(--amber-soft)] text-soft" : "border-line bg-surface text-soft")}>
              <span className="font-semibold text-ink">{f.label}.</span> {f.detail}
            </li>
          ))}
        </ul>
      )}

      {food.claims.length > 0 && (
        <div>
          <div className="eyebrow mb-1">Claims printed on the label</div>
          <ul className="m-0 grid list-none gap-1.5 p-0">
            {food.claims.map((c, i) => (
              <li key={i} className="rounded-lg border border-line bg-surface px-2.5 py-2 text-[12.5px] leading-relaxed text-soft">
                <span className="font-medium text-ink">“{c.text}”</span> — {c.note}
                {c.needsReview && <span className="tag tag-amber ml-1.5">Needs source review</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <dl className="grid gap-1 text-[12.5px] text-soft sm:grid-cols-2">
        {food.allergensDetected.length > 0 && (
          <div>
            <dt className="eyebrow">Allergens stated</dt>
            <dd className="m-0">{food.allergensDetected.join(", ")}</dd>
          </div>
        )}
        {food.dateMark && (
          <div>
            <dt className="eyebrow">Date mark</dt>
            <dd className="m-0">
              “{food.dateMark.raw}” — {food.dateMark.interpretation} <span className="text-muted">{food.dateMark.caveat}</span>
            </dd>
          </div>
        )}
        {food.licence && (
          <div className="sm:col-span-2">
            <dt className="eyebrow">FSSAI licence</dt>
            <dd className="m-0">
              {food.licence.raw} — {food.licence.note}
            </dd>
          </div>
        )}
        {food.missingFields.length > 0 && (
          <div className="sm:col-span-2">
            <dt className="eyebrow">Not read from the label</dt>
            <dd className="m-0 text-muted">{food.missingFields.join(", ")}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

/* ── Sources ─────────────────────────────────────────────────────────────── */

function LegalMatchCard({ match }: { match: LegalMatch }) {
  const eligible = ELIGIBLE_STATUSES.includes(match.reviewStatus);
  return (
    <article className="card space-y-2 px-3 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="m-0 text-[14px] font-semibold leading-snug text-ink">
            {match.actTitle} — {match.section}
          </h4>
          <div className="mt-0.5 font-mono text-[11px] text-muted">
            {match.jurisdiction} · source version {match.sourceVersion} · registry confidence {formatPercent(match.confidence)}
          </div>
        </div>
        <span className={cn("tag", statusTagClass(match.reviewStatus))}>{SOURCE_STATUS_LABEL[match.reviewStatus]}</span>
      </div>
      <p className="m-0 text-[13px] leading-relaxed text-soft">{match.whyItMayApply}</p>
      {match.factsSupportingMatch.length > 0 && (
        <div>
          <div className="eyebrow mb-1">Facts that may support it</div>
          <ul className="m-0 list-disc space-y-1 pl-5 text-[12.5px] leading-relaxed text-soft">
            {match.factsSupportingMatch.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </div>
      )}
      {match.missingFacts.length > 0 && (
        <div>
          <div className="eyebrow mb-1">Facts not yet established</div>
          <ul className="m-0 list-disc space-y-1 pl-5 text-[12.5px] leading-relaxed text-soft">
            {match.missingFacts.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </div>
      )}
      {match.exceptionsOrCaveats.length > 0 && (
        <div>
          <div className="eyebrow mb-1">Exceptions and caveats</div>
          <ul className="m-0 list-disc space-y-1 pl-5 text-[12.5px] leading-relaxed text-muted">
            {match.exceptionsOrCaveats.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line pt-2 text-[12px] text-muted">
        <a href={match.officialSourceUrl} target="_blank" rel="noopener noreferrer" className="link inline-flex items-center gap-1 font-medium">
          {match.sourceTitle} <span className="font-mono text-[10.5px]">({safeHostname(match.officialSourceUrl)})</span>
          <ExternalLink aria-hidden size={12} />
        </a>
        <span>Source last checked {formatDate(match.lastVerifiedAt)}</span>
        <span>Next review {formatDate(match.nextReviewAt)}</span>
      </div>
      <p className="m-0 text-[12px] leading-relaxed text-muted">
        {match.commencementStatus} {match.humanReviewRequired ? "A qualified human reviewer has not signed off this record. " : ""}
        {match.reviewNotes ?? (eligible ? "The official source page is linked; that is a source check, not legal advice." : "Withheld records are never shown as applicable.")}
      </p>
    </article>
  );
}

function AuthorityCard({ channel, isSuggested }: { channel: AuthorityMatch; isSuggested: boolean }) {
  const eligible = ELIGIBLE_STATUSES.includes(channel.verificationStatus) && channel.lastCheckedAt !== null;
  return (
    <article className={cn("card space-y-1.5 px-3 py-3", isSuggested && "border-teal/40")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="m-0 text-[14px] font-semibold leading-snug text-ink">{channel.name}</h4>
          <div className="mt-0.5 text-[12px] text-muted">
            {channel.fit === "primary" ? "Primary fit" : channel.fit === "conditional" ? "Conditional fit" : "Support channel"} · {channel.scope}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {isSuggested && <span className="tag tag-teal">Suggested handoff channel</span>}
          <span className={cn("tag", statusTagClass(channel.verificationStatus))}>{SOURCE_STATUS_LABEL[channel.verificationStatus]}</span>
        </div>
      </div>
      <p className="m-0 text-[13px] leading-relaxed text-soft">{channel.notes}</p>
      {channel.contactNote && <p className="m-0 text-[12.5px] leading-relaxed text-muted">{channel.contactNote}</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line pt-2 text-[12px] text-muted">
        <a href={channel.url} target="_blank" rel="noopener noreferrer" className="link inline-flex items-center gap-1 font-medium">
          {channel.channelName} · {safeHostname(channel.url)} <ExternalLink aria-hidden size={12} />
        </a>
        <span>Last checked {channel.lastCheckedAt ? formatDate(channel.lastCheckedAt) : "not recorded"}</span>
        <span>Next review {channel.nextReviewAt ? formatDate(channel.nextReviewAt) : "not scheduled"}</span>
        {!eligible && <span className="text-amber">Not eligible for handoff in its current registry state.</span>}
      </div>
    </article>
  );
}

function SourcesTab({ state }: { state: CaseState }) {
  const shownIds = new Set(state.legalMatches.map((m) => m.recordId));
  const withheld = state.legalCandidates.filter((c) => !shownIds.has(c.recordId));
  const jurisdiction = state.location?.jurisdiction;
  const suggestedId =
    [...state.authorities]
      .filter((a) => ELIGIBLE_STATUSES.includes(a.verificationStatus) && a.lastCheckedAt !== null)
      .sort((a, b) => (a.fit === "primary" ? -1 : 0) - (b.fit === "primary" ? -1 : 0))[0]?.authorityId ?? null;

  return (
    <div className="space-y-4">
      <section aria-label="Location coverage" className="card px-3 py-3">
        <div className="mb-1.5 flex items-center gap-2">
          <MapPin aria-hidden size={14} className="text-soft" />
          <h3 className="m-0 text-[13px] font-semibold text-ink">Location coverage</h3>
        </div>
        {!state.location ? (
          <p className="m-0 text-[13px] leading-relaxed text-muted">
            No location was provided (or location consent is off). Location-dependent routes stay unknown or out of scope.
          </p>
        ) : !jurisdiction ? (
          <p className="m-0 text-[13px] leading-relaxed text-soft">
            Location recorded as area “{state.location.label}” ({state.location.source}). Coverage lookup has not run yet.
          </p>
        ) : (
          <div className="space-y-1.5 text-[13px] leading-relaxed text-soft">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-ink">
                {jurisdiction.city}, {jurisdiction.state}, {jurisdiction.country}
              </span>
              <span className={cn("tag", jurisdiction.status === "in_scope" ? "tag-teal" : "tag-amber")}>
                {jurisdiction.status === "in_scope" ? "In pilot registry scope" : jurisdiction.status === "out_of_scope" ? "Out of pilot scope" : "Coverage unknown"}
              </span>
            </div>
            <p className="m-0">{jurisdiction.coverageNote}</p>
            <p className="m-0 font-mono text-[10.5px] text-muted">
              Area-level lookup from a versioned place registry — no live geocoder or GPS was used. Checked {formatDateTime(jurisdiction.checkedAt)}.
            </p>
          </div>
        )}
      </section>

      <section aria-label="Legal sources" className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="m-0 inline-flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">
            <BookOpen aria-hidden size={13} /> Legal records — possibly applicable
          </h3>
          <span className="font-mono text-[10.5px] text-muted">{state.legalMatches.length} shown</span>
        </div>
        {!state.legalRetrievalDone ? (
          <EmptyLine>No legal retrieval has run for this case yet.</EmptyLine>
        ) : state.legalMatches.length === 0 ? (
          <EmptyLine>
            No legal record passed the verification gate for this category and place. FixSolution cites nothing here rather than showing unverified law.
          </EmptyLine>
        ) : (
          state.legalMatches.map((m) => <LegalMatchCard key={m.id} match={m} />)
        )}

        {state.legalRetrievalDone && withheld.length > 0 && (
          <details className="rounded-xl border border-line bg-surface px-3 py-2.5">
            <summary className="text-[12.5px] font-semibold text-soft">
              {withheld.length} candidate record{withheld.length === 1 ? "" : "s"} withheld by the verification gate
            </summary>
            <p className="mt-2 mb-2 text-[12.5px] leading-relaxed text-muted">
              These records were discovered for this category but are not eligible for display (for example unverified, stale, superseded or outside scope). They are not cited in the draft and are never shown as applicable.
            </p>
            <ul className="m-0 grid list-none gap-1 p-0 font-mono text-[11px] text-muted">
              {withheld.map((c) => (
                <li key={c.recordId} className="flex items-center justify-between gap-2 rounded-md border border-line px-2 py-1">
                  <span>{c.recordId}</span>
                  <span>
                    {c.effectiveStatus} · match {formatPercent(c.score)}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section aria-label="Official channels" className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="m-0 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">Official channels from the registry</h3>
          <span className="font-mono text-[10.5px] text-muted">{state.authorities.length} found</span>
        </div>
        {state.authorities.length === 0 ? (
          <EmptyLine>
            {state.flags.includes("authority_looked_up")
              ? "No official channel in the registry is eligible for this category and place. No handoff is offered."
              : "No authority lookup has produced a result for this case."}
          </EmptyLine>
        ) : (
          state.authorities.map((a) => <AuthorityCard key={a.id} channel={a} isSuggested={a.authorityId === suggestedId} />)
        )}
        <p className="m-0 text-[12px] leading-relaxed text-muted">
          Registry links open official government pages in a new tab. FixSolution does not submit forms on your behalf and does not confirm that an agency received anything.
        </p>
      </section>
    </div>
  );
}

/* ── Draft ───────────────────────────────────────────────────────────────── */

function DraftTab({ state }: { state: CaseState }) {
  const draft = state.draft;
  if (!draft) {
    return (
      <EmptyLine>
        No draft exists yet. Drafts are composed only for categories that need one, from recorded facts and eligible registry sources; they are never free-form model prose.
      </EmptyLine>
    );
  }
  const blocking = draft.verification.issues.filter((i) => i.severity === "blocking");
  const warnings = draft.verification.issues.filter((i) => i.severity === "warning");
  return (
    <div className="space-y-3">
      <section className="card px-3 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="m-0 text-[13.5px] font-semibold text-ink">{draft.title}</h3>
          <span className="tag">Version {draft.version}</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <ProvenanceTag value={draft.editedByUser ? "USER_PROVIDED" : "MODEL_INFERRED"} />
          <span className="tag">{draft.claims.length} claim-bearing lines</span>
          <span className="tag">{draft.language.toUpperCase()}</span>
        </div>
        <p className="mt-1.5 mb-0 text-[12px] leading-relaxed text-muted">
          {draft.editedByUser
            ? "You have edited this draft. Changed lines are no longer mapped to a basis until they pass verification again."
            : "Assembled deterministically from the case facts, your own wording and eligible registry records — not written free-form by a language model."}
        </p>
      </section>

      <section
        className={cn(
          "rounded-xl border px-3 py-3",
          draft.verification.passed ? "border-teal/40 bg-[var(--teal-soft)]" : "border-amber/50 bg-[var(--amber-soft)]",
        )}
        aria-label="Draft claim verification"
      >
        <div className="flex flex-wrap items-center gap-2">
          {draft.verification.passed ? (
            <CheckCircle2 aria-hidden size={16} className="text-teal" />
          ) : (
            <AlertTriangle aria-hidden size={16} className="text-amber" />
          )}
          <h3 className={cn("m-0 text-[13.5px] font-semibold", draft.verification.passed ? "text-teal" : "text-amber")}>
            {draft.verification.passed ? "Claim check passed" : "Claim check blocked"}
          </h3>
          <span className="font-mono text-[10.5px] text-muted">
            {draft.verification.mappedClaimCount}/{draft.verification.claimCount} claim lines mapped to a recorded basis
          </span>
        </div>
        <p className="mt-1 mb-0 text-[12.5px] leading-relaxed text-soft">
          {draft.verification.passed
            ? "Every claim-bearing line is backed by a recorded fact, your own attribution, or a registry source. This checks the draft text, not whether a claim is true."
            : "Approval stays blocked until the blocking issues below are fixed and the draft passes again."}
        </p>
        {(blocking.length > 0 || warnings.length > 0) && (
          <ul className="mt-2 mb-0 grid list-none gap-1.5 p-0">
            {[...blocking, ...warnings].map((issue, i) => (
              <li key={i} className="rounded-lg border border-line bg-surface px-2.5 py-2 text-[12.5px] leading-relaxed text-soft">
                <span className={cn("tag mr-1.5", issue.severity === "blocking" ? "tag-amber" : "")}>
                  {issue.severity === "blocking" ? "Blocking" : "Warning"}
                </span>
                {issue.message}
                {issue.claim && <div className="mt-1 font-mono text-[11px] text-muted">“{issue.claim}”</div>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card px-3 py-3" aria-label="Draft text">
        <div className="eyebrow mb-1.5">Draft text</div>
        <pre className="thin-scroll m-0 overflow-x-auto whitespace-pre-wrap break-words font-sans text-[13.5px] leading-relaxed text-ink">{draft.body}</pre>
      </section>

      {draft.claims.length > 0 && (
        <section className="space-y-1.5" aria-label="Claim-by-claim basis">
          <h3 className="m-0 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">Claim-by-claim basis</h3>
          {draft.claims.map((claim) => (
            <div key={claim.id} className="card px-3 py-2">
              <p className="m-0 text-[13px] leading-relaxed text-ink">{claim.text}</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <span className="tag">{BASIS_LABEL[claim.basis] ?? claim.basis}</span>
                <ProvenanceTag value={claim.provenance} />
                {claim.sourceRefs.map((ref) => (
                  <span key={ref} className="font-mono text-[10.5px] text-muted">
                    {ref}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

/* ── Case log ────────────────────────────────────────────────────────────── */

function CaseLogTab({ events }: { events: AgentEvent[] }) {
  if (events.length === 0) return <EmptyLine>No events recorded yet.</EmptyLine>;
  return (
    <ol className="m-0 grid list-none gap-2 p-0">
      {events.map((event) => (
        <li key={event.id} className="card px-3 py-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10.5px] text-muted">
            <span>#{event.seq}</span>
            <span>{formatDateTime(event.at)}</span>
            <span>{event.type}</span>
            {event.status !== "info" && <span>· {event.status.replace("_", " ")}</span>}
          </div>
          <div className="mt-0.5 text-[13px] font-semibold leading-snug text-ink">{event.title}</div>
          <p className="m-0 mt-0.5 text-[12.5px] leading-relaxed text-soft">{event.summary}</p>
          {event.provenance && (
            <div className="mt-1.5">
              <ProvenanceTag value={event.provenance} />
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

/* ── Inspector shell ─────────────────────────────────────────────────────── */

export function Inspector({
  state,
  events,
  activeTab,
  onTabChange,
  mode,
}: {
  state: CaseState;
  events: AgentEvent[];
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  mode: "live" | "demo";
}) {
  const counts: Record<InspectorTab, string> = {
    evidence: state.evidence.length ? String(state.evidence.length) : "",
    findings: state.findings.length || state.food ? String(state.findings.length + (state.food ? 1 : 0)) : "",
    sources: state.legalMatches.length + state.authorities.length > 0 ? String(state.legalMatches.length + state.authorities.length) : "",
    draft: state.draft ? `v${state.draft.version}` : "",
    log: events.length ? String(events.length) : "",
  };

  return (
    <aside aria-label="Case inspector" className="panel flex min-w-0 flex-col overflow-hidden">
      <div role="tablist" aria-label="Inspector sections" className="thin-scroll flex gap-1 overflow-x-auto border-b border-line bg-bg-elev px-2 pt-2">
        {TABS.map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`insp-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`insp-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onTabChange(tab.id)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                e.preventDefault();
                const idx = TABS.findIndex((t) => t.id === tab.id);
                const next = TABS[(idx + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length]!;
                onTabChange(next.id);
                document.getElementById(`insp-tab-${next.id}`)?.focus();
              }}
              className={cn(
                "inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-t-lg border-b-2 px-3 text-[13px] font-semibold transition-colors",
                selected ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink",
              )}
            >
              {tab.label}
              {counts[tab.id] && <span className="font-mono text-[10.5px] text-muted">{counts[tab.id]}</span>}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={`insp-panel-${activeTab}`}
        aria-labelledby={`insp-tab-${activeTab}`}
        className="thin-scroll max-h-none overflow-y-auto p-3 xl:max-h-[calc(100vh-190px)]"
      >
        {activeTab === "evidence" && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-[12.5px] text-muted">
              <FileText aria-hidden size={13} />
              <span>Attachments are stored with explicit consent; image metadata is stripped on upload.</span>
            </div>
            {state.evidence.length === 0 ? (
              <EmptyLine>No attachments were added to this case.</EmptyLine>
            ) : (
              state.evidence.map((item) => <EvidenceCard key={item.id} item={item} state={state} mode={mode} />)
            )}
          </div>
        )}

        {activeTab === "findings" && (
          <div className="space-y-3">
            {state.food && <FoodSummary food={state.food} />}
            {state.findings.length === 0 && !state.food ? (
              <EmptyLine>No findings have been recorded yet. Findings appear as the agent completes checks.</EmptyLine>
            ) : (
              state.findings.map((finding) => (
                <article key={finding.id} className="card px-3 py-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="m-0 text-[13.5px] font-semibold leading-snug text-ink">{finding.title}</h3>
                    <ProvenanceTag value={finding.provenance} />
                  </div>
                  <p className="m-0 mt-1 text-[13px] leading-relaxed text-soft">{finding.detail}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="tag">{finding.kind}</span>
                    {typeof finding.confidence === "number" && <Confidence value={finding.confidence} />}
                    {finding.needsReview && <span className="tag tag-amber">Needs human review</span>}
                    {finding.sourceRefs.map((ref) => (
                      <span key={ref} className="font-mono text-[10.5px] text-muted">
                        {ref}
                      </span>
                    ))}
                  </div>
                </article>
              ))
            )}
          </div>
        )}

        {activeTab === "sources" && <SourcesTab state={state} />}
        {activeTab === "draft" && <DraftTab state={state} />}
        {activeTab === "log" && <CaseLogTab events={events} />}
      </div>
    </aside>
  );
}

/** Small legend used above the inspector on first view. */
export function ProvenanceLegend() {
  return (
    <details className="card px-3 py-2 text-[12px] text-muted">
      <summary className="font-semibold text-soft">What the labels mean</summary>
      <ul className="m-0 mt-2 grid list-none gap-1.5 p-0">
        {(["USER_PROVIDED", "MODEL_INFERRED", "OCR_EXTRACTED", "OFFICIAL_SOURCE_VERIFIED", "HUMAN_REVIEWED", "USER_CONFIRMED"] as const).map((p) => (
          <li key={p} className="flex flex-wrap items-center gap-2">
            <ProvenanceTag value={p} />
            <span className="min-w-0 flex-1">{PROVENANCE_LABEL[p]} — never a blanket “verified”.</span>
          </li>
        ))}
      </ul>
      <p className="mb-0 mt-2 flex items-start gap-1.5">
        <Info aria-hidden size={13} className="mt-0.5 shrink-0" />
        <span>“Agency-confirmed” is reserved for an agency’s own confirmation. FixSolution has no submission integration, so it never applies that label.</span>
      </p>
    </details>
  );
}
