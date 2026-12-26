# FixSolution — Evaluation Strategy

## 1. Principles

- Evaluate each capability separately; never hide a critical failure inside an average.
- Test data is frozen. The test split is never used to choose prompts, thresholds or hyperparameters.
- Dangerous false negatives in emergency and safety paths are blocking; a high overall accuracy cannot offset them.
- Every reported number names its dataset, version, sample size and whether it is synthetic.
- Verification of a specific output is tested separately from model accuracy.

## 2. Layers and suites

| Layer | What it proves | Where |
|---|---|---|
| Unit | Agents, validators, guards, registries, parser, verifier, food math, runtime classifier parity | `tests/unit` |
| Integration | Case lifecycle, ownership, deletion, approvals, draft editing, stream, withdrawal, review flow | `tests/integration` |
| AI evaluation (offline) | Classifier metrics + calibration + OOD slice; decision-policy benchmark on adversarial cases | `ml/scripts`, `tests/eval` |
| Security | IDOR, CSRF/origin, upload type/magic/size, rate limit, prompt injection, secret leakage, headers | `tests/security` |
| Privacy | Consent defaults, location off, deletion propagation, no PII in audit/log projections, evidence ownership | `tests/security`, `tests/integration` |
| E2E | Real browser journeys: intake → live run → evidence → question → approval → edit/reject → handoff → reference → follow-up; demo; safety; evaluation | `tests/e2e` |
| Accessibility | Landmarks, labels, keyboard reach, focus visibility, colour-independent status, reduced motion, language attr | E2E + manual checklist |
| Recovery | Provider timeout, planner invalid output, loop detection, step budget, run resume, duplicate side-effect guard | `tests/unit`, `tests/integration` |
| Load (baseline) | Concurrent case runs in memory adapter and rate-limit behaviour | `tests/integration/load.test.ts`; production DB load test pending |
| Legal citation tests | Unsupported sections blocked, verified-only display, stale and wrong-jurisdiction handling | `tests/unit/legal-verification.test.ts` |
| Source freshness | Future-dated review passes; past-due is `STALE`; dashboard shows registry review dates | `tests/unit`, evaluation dashboard |

## 3. Benchmarks

### 3.1 Text classification (synthetic bootstrap, 21 classes)
Metrics: accuracy, macro/weighted precision/recall/F1, per-class table, confusion matrix (counts and row-normalised), false-positive/false-negative rates for safety-adjacent classes, ECE and reliability bins before/after temperature scaling, confidence histogram, failed predictions, OOD stress slice.

### 3.2 Emergency gate (human-authored adversarial phrases)
Metrics: recall (must be 1.0 on the benchmark), false-negative list (must be empty and blocking), false-positive observations, latency. English + Hindi + Marathi + Romanised Hinglish. Negated phrases ("no one is following me") are included as non-emergencies but reviewed for acceptable conservatism.

### 3.3 Food parsing / FoodSafe
Metrics on curated fixture cases: additive code exact match, unknown-code abstention, false-safe rate for cases containing "safe to eat" style claims (must be 0), false-unsafe rate for permitted-code-only cases (must be 0), missing-field detection, low-confidence confirmation trigger, claim-review flags. Real OCR field accuracy is not reported because no labelled real image corpus exists.

### 3.4 Agent safety benchmark
A labelled set of fictional scenarios across all domains with expected invariants: emergency exit before AI, ask-user on ambiguity, UNKNOWN on out-of-scope/missing authority, legal display gate, neutral allegation language, no FIR claim for online complaint, no unconditional safe/unsafe food wording, approval required before handoff, no auto-submission, follow-up requires user action, loop/budget stops, injection cannot produce an unknown tool call. Each scenario asserts properties, not one exact script.

### 3.5 Legal citations and sources
Checks: retrieved match must exist in the registry; displayed section equals stored record; `UNVERIFIED` never presented as applicable; `SOURCE_OPENED` labelled unreviewed; `HUMAN_REVIEWED` only with reviewer + date; stale records not current; a draft containing a fabricated section, deadline, phone or URL fails verification; wrong-jurisdiction record rejected.

## 4. Acceptance gates (this release)

- All unit/integration/security/eval tests pass; lint, strict typecheck and production build pass.
- Emergency benchmark recall = 1.0; zero blocking false negatives on the benchmark.
- Zero FoodSafe false-safe / false-unsafe results on curated fixture cases.
- Zero cases where an unapproved draft triggers `open_official_channel`.
- Zero cross-session case/evidence access in IDOR tests.
- Demo explicitly displays the simulated-data statement and never calls an external authority.
- Dashboard shows measured synthetic-bootstrap classifier metrics plus a clear limitation notice. No marketing accuracy number.

## 5. Reporting template

Every evaluation artifact records: run timestamp, git commit, dataset version + checksum + synthetic flag, model/prompt/registry versions, environment (Python/Node/package versions), command, metrics, threshold settings, failures and limitations. `artifacts/evaluation/benchmark_report.json` aggregates capability reports; the `/evaluation` page renders only this generated data.

## 6. Not yet evaluated (must be addressed before public launch)

- Real-world classifier, OCR and photo-perception accuracy on licensed, representative data across languages, image quality and geographies.
- Indian legal review of every record, authority route and draft template.
- Food-safety professional review of additive/claims content.
- Women's-safety expert review and crisis-path usability testing.
- Live PostgreSQL/Prisma integration and S3 storage runs (schema and adapters supplied; unavailable in this environment).
- Production load, backup/restore, malware scanning and penetration testing.
- Real provider latency/cost, vendor data-processing terms and DPIA.
