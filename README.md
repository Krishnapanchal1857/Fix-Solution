# FixSolution

FixSolution is an autonomous investigation workspace for three domains: civic
issues (Mumbai roads, corruption reports, public-service delays), packaged-food
label analysis (FoodSafe), and women's safety. It is an investigation
instrument: a person creates a case, the deterministic agent loop plans tool
calls, the person steers every decision dock, and every claim is checked
against a verified legal/authority registry before it is displayed.

This is not a chatbot, a website, or a complaint form. There is no sign-in
requirement; a guest session is created on demand. Identity is never required
and no Aadhaar data is collected.

## Stack

- Next.js (App Router) + TypeScript strict + Tailwind CSS v4
- `@google/genai` (optional Gemini planner/perception; no key required)
- Zod for server-side validation
- PostgreSQL + Prisma for production storage; an in-memory store is used in
  development/tests when no database is configured
- Vitest + Playwright for tests
- Python 3 + scikit-learn for the bootstrap training pipeline (TF-IDF +
  logistic regression, temperature calibration)

## Getting started

```bash
npm install
npm run dev        # development server on http://localhost:3000
```

Environment variables (see `.env.example`):

- `APP_ORIGIN` (default `http://localhost:3000`) — must match the Origin header
  for mutating APIs.
- `STORAGE_MODE` (`memory` default in development; `postgres` requires
  `DATABASE_URL`).
- `GEMINI_API_KEY` (optional; enables the Gemini planner/perception paths).
- `REVIEWER_TOKEN` (optional; enables the review queue, needs ≥8 chars).
- `SMS_PROVIDER=mock` (development only) enables the optional phone check
  mock; it returns a code to the browser and sends no SMS. It is refused when
  `NODE_ENV=production`. Raw phone numbers are never stored (HMAC + masked label).

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest unit/integration/eval suites |
| `npm run test:eval` | Benchmark gate tests |
| `npm run test:e2e` | Playwright journeys |
| `npm run eval:report` | Regenerate `artifacts/evaluation/benchmark_report.json` and `model_history.json` |
| `npm run model:export` | Re-export the TS classifier from the Python artifacts |

## Architecture (summary)

One modular monolith. Layers:

- `src/domain` — taxonomy (21 categories across 3 domains), schemas, case state.
- `src/knowledge` — versioned registries: legal sources (only records actually
  opened can be display-eligible; unverified records are never shown as
  applicable), authorities, food additive reference table.
- `src/agent` — deterministic emergency preflight (runs before any planner,
  model or perception call), tool registry with server-side validation,
  loop detection, step budget, retries/timeouts, pause/resume, approval
  checkpoints with payload hashing, draft claim verification.
- `src/ai` — optional Gemini planner/perception adapters, fixture perception,
  deterministic classifier (runtime parity with the exported sklearn model),
  food label parser with confirmation flow for unreadable codes.
- `src/server` — HTTP layer, session/auth, CSRF/origin checks, rate limits,
  uploads, demo tokens (stateless sealed tokens), review queue, OTP mock.
- `src/eval` — harnesses and benchmarks: emergency gate (recall must be 1.0),
  FoodSafe fixtures (no false safe/unsafe wording), legal registry checks,
  agent safety invariants (13 scenarios / 51 property checks).

Two planners exist behind one port: the deterministic local policy (always
available) and the optional Gemini planner. The agent never claims an LLM
chose a step unless the Gemini planner actually did. Legal output always
distinguishes provenance: user-provided, AI-inferred, OCR-extracted,
official-source-checked, human-reviewed, user-confirmed and agency-confirmed.
There is no blanket "Verified" badge.

## Evaluation evidence

- `artifacts/evaluation/classification_metrics.json` — real TF-IDF +
  logistic-regression metrics (accuracy, macro precision/recall/F1, ECE,
  per-class table, confusion matrix, reliability bins, failed predictions,
  OOD slice, thresholds).
- `artifacts/evaluation/benchmark_report.json` — combined report of the
  emergency gate (22/22 emergency phrases, recall 1.0, zero false
  negatives/positives), FoodSafe fixtures (11 fixtures, all 4 gates pass),
  legal verification (13/13 checks), and agent safety (13/13 scenarios,
  51 checks).
- `artifacts/evaluation/model_history.json` — recorded model version per run
  with drift delta.

Measured bootstrap metrics: test accuracy 0.5397, macro-F1 0.4779,
ECE 0.4216 → 0.1014 after temperature calibration, OOD macro-F1 0.627.
The dataset is synthetic (authored bootstrap corpus). The dashboard shows a
persistent "bootstrap evaluation — not real-world accuracy" notice when the
synthetic flag is true.

## Limitations (recorded)

- No live PostgreSQL in the build environment; Prisma adapter is supplied but
  not live-verified.
- No Gemini API key; Gemini paths are code-reviewed and fixture-tested only.
- No SMS provider; phone verification is a non-production mock.
- No geocoder, S3, or official complaint submission integration.
- No qualified legal, food-safety or women's-safety human reviewer; registry
  records are UNVERIFIED or SOURCE_OPENED (not human-reviewed).
- The classifier is a linear TF-IDF model; real-world accuracy is not claimed.

## Routes

- `/workspace` — investigation console (guest session, intake, timeline,
  decision dock, inspector).
- `/demo` — fictional demo scenarios (banner: "Demonstration only").
- `/safety` — women's safety companion (emergency numbers first).
- `/evaluation` — evaluation dashboard (data completeness strip, capability
  tabs, per-class table, confusion matrix, reliability bins, failed
  predictions, OOD slice, thresholds/gates, model history).
- `/review` — human review queue (token-gated; token held in memory only).

## Repository layout

```
src/domain        schemas, taxonomy, case state
src/knowledge     legal sources, authorities, additive table, classifier model
src/agent        orchestrator, tools, registry, planners, draft/approval logic
src/ai           emergency rules, classifier runtime, food parser, perception
src/server       HTTP routes, session, security, uploads, demo tokens, review, OTP
src/eval         harness + benchmarks (emergency, food, legal, agent)
src/app          App Router pages (workspace, demo, safety, evaluation, review)
tests           vitest suites (unit, integration, eval)
e2e             Playwright journeys
ml              Python training pipeline and export scripts
artifacts       generated metrics, benchmarks, model exports
docs            architecture, model, evaluation, UI and milestone plans
```
