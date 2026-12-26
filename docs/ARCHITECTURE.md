# FixSolution — Technical Architecture

Status: implementation baseline, 26 December 2026. This document records engineering decisions; the four supplied specification documents remain the product source of truth.

## 1. Shape of the system

FixSolution is a modular monolith deployed as one Next.js application with one PostgreSQL database and one private evidence-storage adapter.

```
Browser (investigation console, demo, safety screen, evaluation, review)
        │  same-origin fetch + signed HttpOnly session cookie
        ▼
Next.js App Router route handlers  ──►  security layer
        │                               (origin check, rate limit, Zod, ownership)
        ▼
Case service ──► Agent orchestrator ──► Tool registry (Zod schemas + server guards)
        │              │                       │
        │              │                       ├─ classification / urgency
        │              │                       ├─ evidence perception
        │              │                       ├─ legal + authority registries
        │              │                       ├─ food additive interpretation
        │              │                       └─ draft + verification + approval
        │              ▼
        │        Planner port  ──► Gemini planner (optional, server-only)
        │                      └─► Deterministic local planner (always available)
        ▼
Case store port ──► Prisma/PostgreSQL (default production path)
                └─► Ephemeral memory store (explicit development/test mode only)

Evidence storage port ──► private local filesystem (MVP) / S3-compatible adapter (not yet implemented)
```

Key decisions:

| ID | Decision | Reason |
|---|---|---|
| ADR-01 | One orchestrating agent with tools, not multiple autonomous LLM agents. | Matches the blueprint; keeps permission and state rules in one place. |
| ADR-02 | The agent loop is `observe → plan → validate → execute → reduce → repeat`; no fixed tool sequence. The policy lives behind a planner port. | Lets a model choose among tools while the server enforces budgets, approval and state. |
| ADR-03 | Ship two planners: optional Gemini and an always-available deterministic policy. If Gemini is unconfigured, forbidden or failing, the run falls back and records that fact. | The platform must run and be testable without a paid provider; the UI never implies an LLM chose a step when it did not. |
| ADR-04 | The emergency gate runs before any planner or perception call. | Emergency guidance must not wait for AI, forms or sign-in. |
| ADR-05 | A planner proposal is only a request. The registry validates the tool name and arguments; guards validate state preconditions. | Prompt injection in descriptions, OCR or model output cannot invoke arbitrary tools. |
| ADR-06 | Legal knowledge is data, not model memory. A record is displayable as a legal match only after `retrieve` and `verify_legal_match`. | Currentness and citation correctness must be independently checkable. |
| ADR-07 | Guest-first identity: signed anonymous session; optional display name and optional mockable phone OTP. No Aadhaar, no mandatory identity data. | The least identity data needed. A verified phone is labelled as phone verification only. |
| ADR-08 | The case store is a port. Production selects Prisma/PostgreSQL unless `STORAGE_MODE=memory` is explicitly set. | PostgreSQL is the source of truth. The memory adapter exists so CI, the reference demo and offline development do not pretend to have a database. |
| ADR-09 | The demo calls the same orchestrator with fixture perception, fixture location and a no-op external channel. It never writes to the case store and never calls a real government service. | One engine, one set of guards; simulated boundaries are explicit. |
| ADR-10 | `APPROVED`, `USER_REPORTED_SUBMITTED` and `USER_REPORTED_RESOLVED` are distinct states. The platform has no complaint-submission integration. | Approval is not filing. A user statement is not agency confirmation. |
| ADR-11 | The trained text classifier is a base model with a JSON linear export evaluated at runtime; a deterministic emergency classifier sits beside it. | Reproducible, inspectable and cheap; emergency recall is not delegated to a small seed-trained model. |
| ADR-12 | Tesseract is not introduced. Label OCR/perception uses the optional multimodal provider; when unavailable the agent asks the user to type or confirm label text. | Avoids shipping a large in-process OCR stack before measuring whether it improves field accuracy. |

## 2. Agent runtime

### 2.1 Case state

`CaseState` is a versioned, Zod-validated JSON document containing objective, description, language, classification, urgency, location/jurisdiction, facts, evidence metadata and analyses, findings, legal matches, authorities, food analysis, draft, approvals, pending question, follow-up, status and run budget. Events are stored separately as an ordered, append-only log (`AgentEvent`).

Every fact, finding, citation and draft claim carries a provenance tag:

`USER_PROVIDED`, `MODEL_INFERRED`, `OCR_EXTRACTED`, `OFFICIAL_SOURCE_VERIFIED`, `HUMAN_REVIEWED`, `USER_CONFIRMED`, `AGENCY_CONFIRMED`.

No generic "verified" badge is rendered. A UI component receives a tag and, where relevant, the precise check (`source opened`, `human reviewed`, `user confirmed`).

### 2.2 Loop and guards

1. **Preflight:** deterministic emergency rules evaluate the description and uploaded text. A positive result writes an emergency event and returns `REFERRED_TO_EMERGENCY` without a planner call.
2. **Plan:** the planner receives a compact state projection, tool catalogue and recent events, and returns `{ tool, args, reason }`.
3. **Validate:** registry membership → Zod input schema → server guard. Unknown tools, malformed arguments, unapproved external actions and forbidden early finishes are rejected. Planner gets at most two corrective attempts; invalid proposals are logged without raw sensitive content.
4. **Execute:** per-tool timeout, bounded retry with backoff for transient failures, step budget (`20`) and planner budget (`12`). Repeating the same tool+arguments three times, or four steps with no observable state change, pauses the run and records `loop_detected` / `no_progress`.
5. **Reduce:** the tool's reducer applies output to the case. Tools never mutate state directly.
6. **Repeat or pause:** `ask_user` → `NEEDS_INFORMATION`; `request_approval` → `AWAITING_USER_APPROVAL`; `finish` → terminal analysis status. A provider failure pauses, preserving the last persisted state so a retry resumes safely.
7. **Persist and emit:** state is saved after each event; the run stream emits the event and new state as NDJSON. Idempotent side-effect keys are recorded against each event.

### 2.3 Tool inventory

Read-only/analysis: `classify_issue`, `check_urgency`, `analyze_photo`, `extract_document_or_label`, `reverse_geocode`, `lookup_authority`, `retrieve_legal_sources`, `verify_legal_match`, `lookup_food_additive`, `check_duplicates`.
Interaction: `ask_user`, `draft_complaint`, `verify_draft`, `request_approval`, `finish`.
Explicit-side-effect / user-triggered handoff: `open_official_channel`, `record_user_reference`, `create_follow_up`, `create_ics`.
The last group never submits a complaint. `open_official_channel` returns an official URL after a matching approval and is recorded as a handoff, not a filing.

### 2.4 Planning policies

The deterministic policy bases each next tool on current state and previous results. Examples: unclear classification or OCR → `ask_user`; no jurisdiction → ask for a location; out-of-scope jurisdiction → finish as `UNKNOWN` with no definitive legal route; additive not yet looked up → `lookup_food_additive`; draft fails verification → block approval; approval granted → channel handoff. Tool results therefore change the path.

The Gemini planner uses the same port and returns a single tool proposal. It never receives approval, tool execution or state-transition authority. Model name is configured by `GEMINI_PLANNER_MODEL`; a provider timeout disables the LLM for the rest of the run, logs a fallback and continues under the local policy when permitted.

## 3. Verification engine

- **Jurisdiction:** a location is geocoded only with consent. Geocoding produces a coordinate/area, never a legal conclusion. Authority lookup compares the area against versioned registry coverage and returns `in_scope`, `out_of_scope` or `unknown`. No matching record always yields `UNKNOWN`.
- **Legal retrieval:** keyword/tag retrieval over the versioned registry, filtered by jurisdiction and active status. It returns candidates only.
- **Legal verification:** checks record status, jurisdiction, effective dates, review dates and that the displayed section matches registry content. `UNVERIFIED` records cannot be shown as applicable. `SOURCE_OPENED` records may be shown as an official source linked for the stated section, always with `human_review_required: true` and "not legally reviewed"; only a reviewer can promote a record to `HUMAN_REVIEWED`.
- **Draft verification:** sentence-level claims are mapped to case facts, user assertions or registry sources. Section numbers, deadlines, phone numbers and URLs absent from those bases are blocking issues. The draft is regenerated from structured state, not free-form model prose.
- **Source freshness:** records carry `next_review_at`. A record past its review date is returned as `STALE` and cannot be presented as current.

## 4. Data and storage

PostgreSQL tables (Prisma): `User`, `Case`, `CaseEvent`, `Evidence`, `AgentRun`, `Approval`, `ConsentRecord`, `AuditEvent`, `ReviewItem`, `ModelEvaluation`, `KnowledgeSnapshot`. Full case state lives in `Case.state` JSONB; query-relevant fields (owner, domain, status, timestamps, deleted flag) are columns. Evidence files are private, content-hashed, metadata-stripped for images and served only through an ownership-checked route.

Retention defaults (configurable; not a substitute for the legal policy): draft cases 30 days, evidence 30 days, safety cases 7 days, audit events 180 days. Deletion is immediate for case state and evidence objects and is recorded in the audit log using an internal actor reference only. Backups and provider logs are deployment-level dependencies to configure before launch.

## 5. Privacy and security controls in this build

- Signed HttpOnly, SameSite=Lax session cookie; `Secure` in production; server-generated subject ID; no identity claims beyond what was checked.
- Same-origin check on all mutating API requests; per-session/IP rate limits; body and file size limits; Zod validation at every boundary.
- Upload allow-list (JPEG/PNG/WebP/PDF), magic-byte and size checks, SHA-256 content hash, image re-encode through `sharp` to strip EXIF/GPS, private storage key, ownership-checked retrieval. PDFs are treated as untrusted input and are not executed.
- Prompt-injection containment: untrusted content is delimited and labelled as data in provider prompts; no provider response can call a tool directly; the server validates every call and action.
- Secrets only in server environment; `.env*` ignored except `.env.example`; environment validation refuses insecure production configuration.
- Redacted structured logs; no raw description, exact location, phone number or evidence bytes in logs.
- Women's Safety location sharing is off by default. The MVP has no outbound SMS/WhatsApp provider, so the sharing control is a local, clearly labelled simulation; no live location leaves the browser.
- Content Security Policy, frame denial, MIME sniffing prevention and referrer policy are set in `next.config.ts`.

## 6. External dependencies and honest boundaries

| Dependency | State | Behaviour when absent |
|---|---|---|
| PostgreSQL | Schema and Prisma adapter supplied; no server available in this build environment. | Memory store only when explicitly selected; production mode surfaces a setup error instead of silently degrading. |
| Gemini API | Server-only client implemented; no key present. | Perception returns "unavailable" and asks for text; planner uses local policy and labels the choice in the trace. |
| Geocoder | Demo coordinates are fixtures; live geocoding is not enabled. | User-entered area is matched against registry coverage only; coordinates remain user-provided. |
| SMS/OTP | Provider port with a development mock only. | UI shows phone verification as unavailable in production unless a provider is configured. |
| Government submission | None. | Only an official-portal handoff and a user-reported reference are supported. |
| S3 evidence storage | Port and local-disk adapter only. | Local private directory; must be replaced or mounted persistently before production. |

## 7. Code map

```
src/app/          routes, pages, API handlers
src/components/   workspace, demo, safety, evaluation, review UI
src/domain/       taxonomy, schemas, status/provenance constants
src/agent/        orchestrator, planners, guards, registry, tool implementations, demo fixtures
src/ai/           provider wrappers, emergency rules, classifier runtime, food label parser, prompt safety
src/knowledge/    versioned JSON registries and loader/verifier
src/server/       env, session, security, stores, uploads, case service, draft verification
ml/               reproducible Python dataset + training + evaluation pipeline
tests/            unit, integration, security, AI evaluation and Playwright journeys
artifacts/        generated evaluation reports and model artifacts (real output only)
docs/             architecture, plans, decisions, limitations and release evidence
```
