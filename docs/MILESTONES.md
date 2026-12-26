# FixSolution — Milestone Execution Plan

Greenfield repository. Milestones follow the ten areas in the master blueprint, delivered as one modular monolith. Statuses are updated only when the stated checks have been run.

| Milestone | Scope | Acceptance evidence | Status |
|---|---|---|---|
| M1 Foundation & security | Next.js/TS strict/Tailwind scaffold, env validation, Prisma schema, security headers, session, ownership, rate limit, store port, upload storage | `npm run lint`, `npm run typecheck`, `npm test` (14 files / 112 tests), `npm run build` clean; unit suites `session-token.test.ts`, `security-origin.test.ts`, `uploads.test.ts`, `memory-store.test.ts`; E2E mock OTP flow (`e2e/journeys.spec.ts`) | Completed |
| M2 Knowledge registries | Versioned legal, authority, additive, routing data; verification status rules; source schema; freshness | `runLegalBenchmark()` 13/13 checks; `src/eval/legal-benchmark.ts`; unverified never shown as applicable; out-of-scope → UNKNOWN | Completed |
| M3 Agent core | Schemas, orchestrator loop, tool registry, local planner, optional Gemini planner, guards, retries, timeouts, loop detection, budgets, event log, pause/resume | `runAgentBenchmark()` 13 scenarios / 51 checks; `tests/unit/registry.test.ts`, `tests/unit/approval-hash.test.ts`, `tests/unit/case-actions.test.ts`; E2E approval checkpoint journey | Completed |
| M4 Training & perception | Taxonomy, seed corpus, reproducible Python pipeline, calibration, TS export + parity, emergency rules, provider wrappers, label parser | `ml/` pipeline + `artifacts/evaluation/classification_metrics.json` (21 classes, train 252 / val 63 / test 63 / OOD 42; test acc 0.5397, macro-F1 0.4779, ECE 0.4216 → 0.1014, OOD macro-F1 0.627); `tests/unit/runtime-classifier.test.ts`, `food-parser.test.ts`, `emergency-gate.test.ts`, `benchmarks.test.ts` | Completed |
| M5 Legal & authority reasoning | Geocode fixture, lookup authority, retrieve + verify legal sources, emergency diversion | `runLegalBenchmark()` 13/13; emergency preflight 22/22 recall, 0 FN/FP (`src/eval/emergency-benchmark.ts`); E2E emergency journey | Completed |
| M6 FoodSafe | Label extraction pipeline, additive lookup with category caveat, claims/allergens/date marks, evidence checklist, confirmation flow | `runFoodBenchmark()` 11 fixtures / all 4 gates; `tests/unit/food-parser.test.ts`; category caveats retained; low-confidence ask-user path | Completed |
| M7 Women's Safety | Emergency-first `/safety`, check-in timer, simulated consent-based sharing (off by default, stop works), incident builder, emergency exit in agent | `e2e/smoke.spec.ts` + `e2e/journeys.spec.ts` safety journeys; deterministic emergency exit (`tests/unit/emergency-gate.test.ts`) | Completed |
| M8 Evidence & drafting | Evidence workspace, private retrieval, draft composition, claim verification, edit/re-verify, blocking issues | `tests/unit/draft-claims.test.ts`; `tests/unit/uploads.test.ts`; claim verification gates every sentence before approval; E2E approval journey | Completed |
| M9 Consent, cases & follow-up | Consent records, case memory, approvals, handoff, user-reported reference/status, follow-up + ICS, deletion, privacy settings, optional phone OTP mock | `tests/unit/otp.test.ts`, `tests/unit/demo-token.test.ts`, `tests/unit/case-actions.test.ts`; E2E OTP + privacy journey; `APPROVED` / `USER_REPORTED_SUBMITTED` / `USER_REPORTED_RESOLVED` distinct | Completed |
| M10 Interface, demo & release evidence | Investigation console, demo, evaluation dashboard, review queue, E2E, accessibility checks, benchmark, README, limitations | `npm run build`; `npm run test:e2e` 11/11 Playwright tests; `npm run eval:report` artifacts + 5-entry `model_history.json`; browser console/network checks clean on all 6 routes; `README.md` limitations | Completed |

## Delivery sequence

1. Scaffold and tooling; baseline security and config.
2. Domain schemas/taxonomy; registries and validation rules.
3. Agent loop with tools, local policy, optional Gemini; unit/integration tests.
4. Python seed corpus → training → export → evaluation dashboard data.
5. Server services: session, uploads, cases, approvals, statuses, privacy, review queue.
6. UI system and routes in order: workspace, safety, demo, evaluation, review.
7. Full test suite, lint, typecheck, build, browser E2E, failure fixes.
8. Release documentation: README, source register status, limitations, dependency gaps.

## External dependencies recorded as unavailable

- PostgreSQL server / Docker daemon: not available in the build environment. Prisma schema and adapter are supplied; runtime verification against a live database remains open.
- `GEMINI_API_KEY`: absent. Gemini planner/perception code paths cannot be live-tested; fixture and local-policy paths are tested. A fake-client test covers request validation and failure handling.
- SMS/OTP, live geocoding, S3, official complaint submission: no credentials/integration. Ports, mocks or handoffs are labelled explicitly; `.env` enables the non-production `SMS_PROVIDER=mock` phone check for local/E2E testing (refused in production, raw number never stored).
- Qualified legal, food-safety and women's-safety reviewers: not available. Registry records remain unreviewed and the UI states that.
