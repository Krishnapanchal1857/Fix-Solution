"use client";

import { useRef, useState } from "react";
import {
  Camera,
  ChevronDown,
  FileText,
  Info,
  LoaderCircle,
  MapPin,
  Paperclip,
  ShieldCheck,
  X,
} from "lucide-react";
import { LANGUAGE_LABEL, LANGUAGES, type LanguageCode } from "@/domain/constants";
import type { CreateCaseInput } from "@/domain/schemas";
import { bytesToLabel, cn } from "@/lib/utils";

export interface PendingUpload {
  id: string;
  file: File;
  role: "photo" | "label" | "document";
}

const ACCEPTED_MIME = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_FILES = 4;

export interface IntakeSubmission {
  input: CreateCaseInput;
  uploads: PendingUpload[];
  displayName: string;
}

export function IntakeSheet({
  busy,
  stage,
  error,
  defaultDisplayName,
  signedIn = false,
  onClearError,
  onCreate,
}: {
  busy: boolean;
  stage: string | null;
  error: string | null;
  defaultDisplayName?: string | null;
  signedIn?: boolean;
  onClearError?: () => void;
  onCreate: (submission: IntakeSubmission) => void;
}) {
  const [description, setDescription] = useState("");
  const [language, setLanguage] = useState<LanguageCode>("en");
  const [locationLabel, setLocationLabel] = useState("");
  const [locationConsent, setLocationConsent] = useState(false);
  const [aiProcessing, setAiProcessing] = useState(false);
  const [evidenceStorage, setEvidenceStorage] = useState(false);
  const [research, setResearch] = useState(false);
  const [uploads, setUploads] = useState<PendingUpload[]>([]);
  const [displayName, setDisplayName] = useState(defaultDisplayName ?? "");
  const [fileError, setFileError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const descriptionOk = description.trim().length >= 8;
  const uploadBlockedByConsent = uploads.length > 0 && !evidenceStorage;
  const canSubmit = descriptionOk && aiProcessing && !uploadBlockedByConsent && !busy;

  function addFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    const next = [...uploads];
    let message: string | null = null;
    for (const file of Array.from(list)) {
      if (!ACCEPTED_MIME.includes(file.type)) {
        message = `“${file.name}” is not a supported type. Attach a JPEG, PNG, WebP or PDF.`;
        continue;
      }
      if (file.size > MAX_BYTES) {
        message = `“${file.name}” is ${bytesToLabel(file.size)}. The limit is 8 MB per file.`;
        continue;
      }
      if (next.length >= MAX_FILES) {
        message = `Attach up to ${MAX_FILES} files per investigation.`;
        break;
      }
      next.push({
        id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        role: file.type === "application/pdf" ? "document" : "photo",
      });
    }
    setUploads(next);
    setFileError(message);
    if (fileInput.current) fileInput.current.value = "";
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    onClearError?.();
    if (!descriptionOk) {
      setFormError("Describe the problem in at least a few words (8 characters or more).");
      return;
    }
    if (!aiProcessing) {
      setFormError("AI processing consent is required to investigate. The other consents are optional and separate.");
      return;
    }
    if (uploadBlockedByConsent) {
      setFormError("Attachments need the separate evidence-storage consent. Tick it or remove the attachments.");
      return;
    }
    if (busy) return;
    const label = locationLabel.trim();
    const input: CreateCaseInput = {
      description: description.trim(),
      language,
      ...(label && locationConsent ? { locationLabel: label.slice(0, 240) } : {}),
      consents: {
        aiProcessing: true,
        evidenceStorage,
        locationAccess: locationConsent,
        researchModelImprovement: research,
      },
    };
    onCreate({ input, uploads: uploads.map((u) => ({ ...u })), displayName: displayName.trim() });
  }

  return (
    <section className="panel overflow-hidden" aria-labelledby="intake-heading">
      <div className="border-b border-line bg-bg-elev px-5 py-5 sm:px-7 sm:py-6">
        <div className="eyebrow mb-1.5">New investigation · {signedIn ? "your account" : "guest session"}</div>
        <h1 id="intake-heading" className="display m-0 max-w-[22ch] text-[34px] leading-[1.03] text-ink sm:text-[46px]">
          What went wrong?
        </h1>
        <p className="mt-3 mb-0 max-w-[62ch] text-[14.5px] leading-relaxed text-soft">
          Describe it in your own words. FixSolution classifies it, checks versioned registries and eligible sources, drafts only what it can back up, and
          hands off only with your explicit approval. <strong className="font-semibold text-ink">It never submits a complaint for you.</strong>
        </p>
        <p className="mt-2 mb-0 max-w-[62ch] text-[13px] leading-relaxed text-muted">
          Civic problems · packaged-food labels · safety situations. If someone is in immediate danger, call{" "}
          <a href="tel:112" className="link font-semibold">112</a> or <a href="tel:181" className="link font-semibold">181</a> first —{" "}
          <a href="/safety#emergency" className="link">emergency help needs no form</a>.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="grid gap-6 px-5 py-5 sm:px-7 sm:py-6" noValidate>
        {/* Description */}
        <div>
          <label htmlFor="intake-description" className="mb-1.5 block text-[13.5px] font-semibold text-ink">
            What happened?
          </label>
          <textarea
            id="intake-description"
            className="field min-h-[132px] text-[15px] leading-relaxed"
            placeholder="Example: There is a large pothole outside the station that has been open for two weeks…"
            value={description}
            maxLength={4000}
            disabled={busy}
            required
            aria-describedby="intake-description-help"
            onChange={(e) => setDescription(e.target.value)}
          />
          <div id="intake-description-help" className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
            <span>Plain language is fine. Do not include Aadhaar, ID numbers or passwords.</span>
            <span className="font-mono">{description.length}/4000</span>
          </div>
        </div>

        {/* Attachments */}
        <fieldset className="min-w-0 border-0 p-0">
          <legend className="mb-1.5 text-[13.5px] font-semibold text-ink">
            Attachments <span className="font-normal text-muted">(optional — a photo or label image helps)</span>
          </legend>
          <label
            htmlFor="intake-files"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!busy) addFiles(e.dataTransfer.files);
            }}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-line-strong bg-bg px-4 py-5 text-center transition-colors hover:border-accent/70 hover:bg-surface2",
              busy && "pointer-events-none opacity-60",
            )}
          >
            <Paperclip aria-hidden size={18} className="text-soft" />
            <span className="text-[13.5px] font-semibold text-ink">Drop files here or click to choose</span>
            <span className="text-[12px] leading-relaxed text-muted">JPEG, PNG, WebP or PDF · up to 8 MB each · up to {MAX_FILES} files. Images are re-encoded to strip metadata.</span>
            <input
              ref={fileInput}
              id="intake-files"
              type="file"
              className="sr-only"
              multiple
              accept="image/jpeg,image/png,image/webp,application/pdf"
              disabled={busy}
              onChange={(e) => addFiles(e.target.files)}
            />
          </label>
          {fileError && (
            <p role="alert" className="mt-2 mb-0 rounded-lg border border-amber/40 bg-[var(--amber-soft)] px-2.5 py-2 text-[12.5px] leading-relaxed text-soft">
              {fileError}
            </p>
          )}
          {uploads.length > 0 && (
            <ul className="m-0 mt-2.5 grid list-none gap-2 p-0">
              {uploads.map((u) => (
                <li key={u.id} className="card flex flex-wrap items-center gap-2 px-3 py-2">
                  {u.role === "photo" ? <Camera aria-hidden size={15} className="shrink-0 text-soft" /> : <FileText aria-hidden size={15} className="shrink-0 text-soft" />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-ink" title={u.file.name}>{u.file.name}</span>
                    <span className="block font-mono text-[10.5px] text-muted">{bytesToLabel(u.file.size)} · {u.file.type || "unknown type"}</span>
                  </span>
                  <label className="sr-only" htmlFor={`role-${u.id}`}>Role for {u.file.name}</label>
                  <select
                    id={`role-${u.id}`}
                    className="field h-9 min-h-9 w-auto py-1 text-[12.5px]"
                    value={u.role}
                    disabled={busy}
                    onChange={(e) => {
                      const role = e.target.value as PendingUpload["role"];
                      setUploads((prev) => prev.map((x) => (x.id === u.id ? { ...x, role } : x)));
                    }}
                  >
                    <option value="photo">Photo</option>
                    <option value="label">Label</option>
                    <option value="document">Document</option>
                  </select>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost px-2"
                    aria-label={`Remove ${u.file.name}`}
                    disabled={busy}
                    onClick={() => setUploads((prev) => prev.filter((x) => x.id !== u.id))}
                  >
                    <X aria-hidden size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </fieldset>

        {/* Location */}
        <fieldset className="min-w-0 border-0 p-0">
          <legend className="mb-1.5 text-[13.5px] font-semibold text-ink">
            Area or city <span className="font-normal text-muted">(optional — needed for most civic routes)</span>
          </legend>
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-[220px] flex-1">
              <MapPin aria-hidden size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <label htmlFor="intake-location" className="sr-only">Area or city</label>
              <input
                id="intake-location"
                className="field pl-9"
                placeholder="e.g. Dadar, Mumbai"
                value={locationLabel}
                maxLength={240}
                disabled={busy}
                onChange={(e) => setLocationLabel(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                setLocationLabel("Dadar, Mumbai");
                setLocationConsent(true);
              }}
            >
              Use demo area
            </button>
          </div>
          <label className="check mt-2.5 items-start" htmlFor="intake-location-consent">
            <input
              id="intake-location-consent"
              type="checkbox"
              className="mt-0.5"
              checked={locationConsent}
              disabled={busy}
              onChange={(e) => setLocationConsent(e.target.checked)}
            />
            <span className="leading-relaxed">
              <span className="font-medium text-ink">Use this area for registry coverage lookups.</span> Location is off by default. Nothing is looked up from
              your device or GPS; your text is matched against a versioned place registry for this case only.
            </span>
          </label>
          {locationLabel.trim() && !locationConsent && (
            <p className="mt-1.5 mb-0 text-[12px] leading-relaxed text-amber">
              Location text is kept out of the investigation until this box is ticked. You can also answer a location question later.
            </p>
          )}
        </fieldset>

        {/* Language */}
        <div className="max-w-[280px]">
          <label htmlFor="intake-language" className="mb-1.5 block text-[13.5px] font-semibold text-ink">
            Language
          </label>
          <select
            id="intake-language"
            className="field"
            value={language}
            disabled={busy}
            aria-describedby="intake-language-help"
            onChange={(e) => setLanguage(e.target.value as LanguageCode)}
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {LANGUAGE_LABEL[l]}
              </option>
            ))}
          </select>
          <p id="intake-language-help" className="mt-1.5 mb-0 text-[12px] leading-relaxed text-muted">
            Hindi and Marathi guidance templates are best-effort translations and have not been validated by a professional translator; English is the reference text.
          </p>
        </div>

        {/* Consents */}
        <fieldset className="min-w-0 rounded-2xl border border-line bg-bg-elev p-4">
          <legend className="px-1 text-[13.5px] font-semibold text-ink">Consents — each one is separate</legend>
          <div className="grid gap-2.5">
            <label className="card flex cursor-pointer items-start gap-3 px-3 py-2.5">
              <input
                type="checkbox"
                className="mt-0.5 h-[17px] w-[17px] shrink-0 accent-[var(--accent)]"
                checked={aiProcessing}
                disabled={busy}
                onChange={(e) => setAiProcessing(e.target.checked)}
                required
              />
              <span className="min-w-0 text-[13px] leading-relaxed text-soft">
                <span className="font-semibold text-ink">Allow AI processing for this case (required).</span> Your description and attachments are processed by the
                local classifier and rule engine; if a Gemini key is configured on this server, text may also be sent to Google’s Gemini API for planning or
                perception. Low-confidence results are labelled, never hidden.
              </span>
            </label>
            <label className="card flex cursor-pointer items-start gap-3 px-3 py-2.5">
              <input
                type="checkbox"
                className="mt-0.5 h-[17px] w-[17px] shrink-0 accent-[var(--accent)]"
                checked={evidenceStorage}
                disabled={busy}
                onChange={(e) => setEvidenceStorage(e.target.checked)}
              />
              <span className="min-w-0 text-[13px] leading-relaxed text-soft">
                <span className="font-semibold text-ink">Store attachments I add.</span> Off by default. Needed only if you attach a photo, label or document; you can
                delete the case at any time. {uploadBlockedByConsent && <span className="mt-1 block font-medium text-amber">Tick this to attach the files selected above, or remove them.</span>}
              </span>
            </label>
            <label className="card flex cursor-pointer items-start gap-3 px-3 py-2.5">
              <input
                type="checkbox"
                className="mt-0.5 h-[17px] w-[17px] shrink-0 accent-[var(--accent)]"
                checked={research}
                disabled={busy}
                onChange={(e) => setResearch(e.target.checked)}
              />
              <span className="min-w-0 text-[13px] leading-relaxed text-soft">
                <span className="font-semibold text-ink">Consider this case for model improvement.</span> Off by default. Nothing you submit is used for training
                automatically; women’s-safety cases are never used for training, and any dataset needs separate review.
              </span>
            </label>
          </div>
        </fieldset>

        {/* Advanced */}
        <div className="rounded-2xl border border-line">
          <button
            type="button"
            className="flex w-full items-center justify-between gap-2 rounded-2xl px-4 py-3 text-left text-[13.5px] font-semibold text-soft hover:bg-surface2"
            aria-expanded={advancedOpen}
            aria-controls="intake-advanced"
            onClick={() => setAdvancedOpen((v) => !v)}
          >
            <span>Advanced — optional display name</span>
            <ChevronDown aria-hidden size={16} className={cn("transition-transform", advancedOpen && "rotate-180")} />
          </button>
          {advancedOpen && (
            <div id="intake-advanced" className="border-t border-line px-4 py-3.5">
              <label htmlFor="intake-display-name" className="mb-1 block text-[13px] font-semibold text-ink">
                Display name (optional, unverified)
              </label>
              <input
                id="intake-display-name"
                className="field max-w-[320px]"
                value={displayName}
                maxLength={60}
                disabled={busy}
                placeholder="e.g. Asha"
                onChange={(e) => setDisplayName(e.target.value)}
              />
              <p className="mt-1.5 mb-0 text-[12px] leading-relaxed text-muted">
                No account, email or identity document is needed. A display name is only a label for your own cases and is never treated as identity verification.
                Phone verification is optional and available after the case is created (development mock only in this build).
              </p>
            </div>
          )}
        </div>

        {(formError || error) && (
          <div role="alert" className="rounded-xl border border-amber/50 bg-[var(--amber-soft)] px-3.5 py-3 text-[13px] leading-relaxed text-soft">
            {formError ?? error}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className="btn btn-primary btn-lg" disabled={!canSubmit} data-testid="start-investigation">
            {busy ? <LoaderCircle aria-hidden size={17} className="animate-spin" /> : <ShieldCheck aria-hidden size={17} />}
            {busy ? "Starting…" : "Start investigation"}
          </button>
          {busy && stage && (
            <span role="status" aria-live="polite" className="inline-flex items-center gap-1.5 text-[13px] text-soft">
              <LoaderCircle aria-hidden size={14} className="animate-spin text-accent" /> {stage}
            </span>
          )}
          {!busy && !canSubmit && (
            <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted">
              <Info aria-hidden size={13} />
              {!descriptionOk ? "Add a short description to continue." : !aiProcessing ? "Tick AI processing consent to continue." : uploadBlockedByConsent ? "Attachments need the evidence-storage consent." : ""}
            </span>
          )}
        </div>
        <p className="m-0 text-[12px] leading-relaxed text-muted">
          {signedIn
            ? "Saved to your account. Cases belong to this account only and can be exported or deleted at any time. No Aadhaar or identity documents are ever requested."
            : "No sign-in. No Aadhaar or identity documents. Cases belong to this browser’s signed guest session and can be deleted at any time."}
        </p>
      </form>
    </section>
  );
}
