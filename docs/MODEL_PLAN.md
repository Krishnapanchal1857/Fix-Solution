# FixSolution — Model Development Plan

This plan separates four controls that are often conflated: **training**, **testing**, **validation** and **verification**. No accuracy figure is advertised unless it comes from a reproducible run on a held-out set and is shown with its dataset version and limitations.

## 1. Capability-by-capability build decisions

| Capability | Approach in this release | Why not fine-tune? | Evaluation |
|---|---|---|---|
| Issue understanding / classification | Versioned taxonomy (20 categories, 3 domains); TF-IDF word (1–2 gram) + multinomial logistic regression baseline, exported as JSON for server inference; confidence calibrated by temperature scaling on validation. | Only a small bootstrap corpus exists. A linear baseline is inspectable, cheap, reproducible and honest about uncertainty. | Per-class precision/recall/F1, macro/weighted F1, confusion matrix, calibration (ECE + reliability bins), failed predictions, OOD stress slice. |
| Emergency / risk classification | Deterministic multilingual phrase rules with negation handling; high-recall by design; no trained model in the emergency path. | Dangerous false negatives matter more than elegance; rules are auditable and testable immediately. | Emergency recall on an adversarial labelled phrase set, false-positive review, latency; gate must run before planner. |
| Photo perception (civic) | Optional Gemini multimodal call with strict JSON schema; fixture provider for the demo. | Not enough licensed labelled photos to train a vision model. | Benchmark fixtures for ambiguous vs clear cases, schema-validity rate, abstention checks. Real-world vision accuracy is **not measured**. |
| Food-label OCR / extraction | Optional multimodal extraction of typed fields with per-field confidence, followed by deterministic parsing of additive codes, allergens, claims and FSSAI licence format; user confirmation loop for low confidence; typed-text fallback. | OCR fine-tuning requires a labelled label corpus that is not available. | Fixture field-level accuracy incl. blurred/ambiguous codes, code-normalisation tests, false "safe"/"unsafe" rate on curated cases. Real OCR field accuracy is **not measured** without a labelled real label set. |
| Food additive interpretation | Retrieval over versioned additive registry; reports class, plain-language use and contextual permission status; unknown codes → `UNKNOWN`; never "unsafe" from code presence alone. | Model memory is not a current regulatory source. | Unit tests for permitted/unknown/ambiguous codes, category caveats, blocked "safe to eat" language. Expert review pending. |
| Legal retrieval | Registry retrieval by domain/category/jurisdiction with verification status gate. | Laws change and must be cited from approved sources. | Citation correctness tests, jurisdiction tests, stale-record tests, unverified-record exclusion tests, missing-source tests. |
| Legal interpretation | Structured explanation generated from record fields + case facts, labelled preliminary and "needs legal review". | Free legal reasoning is unsafe here. | Draft/source grounding checks; reviewer queue. |
| Jurisdiction / authority | Versioned coverage registry keyed by city/area and category, with official channel URLs; unknown → `UNKNOWN`. | Rules are small and need explicit maintenance. | Lookup accuracy on curated in-scope/out-of-scope/unsupported cases; missing-record tests. |
| Evidence analysis / completeness | Deterministic checklist per category, user-assertion vs observable separation; OCR results shown for confirmation. | — | Missing/unsupported claim detection tests. |
| Complaint generation & factual verification | Template/deterministic composition from confirmed facts and registry data, followed by claim-to-source verifier. | Free generation risks fabricated facts and citations. | Fixture drafts containing fabricated section, deadline, phone and URL must be rejected; approved drafts must have every factual claim mapped. |
| Multilingual response | Interface languages English, Hindi, Marathi (Romanised input accepted); response templates for core guidance in English/Hindi/Marathi; Gemini can translate free-text findings when configured and marks model-translated content. | Translation quality without evaluation would be overclaimed. | Routing/emergency recall on Romanised/Hindi/Marathi stress examples; UI language snapshots; translation limitations documented. |

## 2. Taxonomy and annotation

- `ml/data/taxonomy.json` is the single label definition consumed by Python and exported to TypeScript. Each label has: id, domain, display name, definition, positive examples/indicators, negative examples/confusable labels, emergency-adjacent flag.
- **Bootstrap corpus:** authored seed utterances in `ml/data/seed_corpus.jsonl`, with `group_id` (paraphrase/source group), `split_hint` optional, language style and a `synthetic: true` flag. It is a synthetic/bootstrap corpus written for engineering validation. The authors are not independent annotators and the corpus is not representative of Mumbai users.
- **Annotation protocol for real data (not yet executed):** two trained annotators label independently; disagreements adjudicated by a third; record label, rationale, confidence and confusable alternative. Inter-annotator agreement (Cohen's κ) is reported. Data can enter only with a documented licence/consent and PII removal. No user cases, women's safety incidents or live-location data enter training by default.
- **Splitting:** grouped by `group_id` (all variants of a pattern stay in one split), stratified by label; frozen test split not used for model selection; an additional out-of-distribution stress file with unseen phrasing/Hinglish is reported separately.
- **Leakage/quality controls:** exact and normalised duplicate detection, empty/short text checks, conflicting-label report, SHA-256 manifest and dataset version.

## 3. Reproducible pipeline (`ml/`)

1. `python ml/scripts/prepare_dataset.py` — validates schema, detects duplicates/conflicts, performs group split, reports class balance, writes `train/val/test.jsonl` + dataset card + manifest.
2. `python ml/scripts/train.py` — trains TF-IDF + logistic regression candidates (`C` grid), selects on validation macro-F1, fits temperature scaling on validation, evaluates frozen test, computes metrics, ECE and reliability bins, writes model artifact, metrics, failed predictions, confusion matrix and model card. Records git commit and package versions.
3. `python ml/scripts/export_ts_model.py` — copies the chosen linear model (vocabulary, IDF, coefficients, intercepts, temperature, labels, threshold) into `src/knowledge/model/` with checksum and model version.
4. `python ml/scripts/benchmark.py` (or recorded pytest/tsx run) — writes separate benchmark results for emergency rules, food parsing, legal verification gates and agent safety cases to `artifacts/evaluation/`.

Artifacts are never hand-edited. The evaluation dashboard reads generated JSON and displays “synthetic bootstrap evaluation” wherever that is the dataset.

## 4. Runtime inference and thresholds

- Text features replicate the training vectoriser (lowercase, unicode word tokens of at least two characters, unigram+bigram counts, sublinear TF, smoothed IDF, L2 norm). A parity test compares Python and TypeScript probabilities on golden inputs; tolerance is recorded.
- Probability = softmax(coefficients · features + intercepts), then temperature-scaled. Confidence is the top-class probability after calibration.
- Configurable thresholds (`src/config.ts`, env overrides): classification `0.55` (tune only with evaluation evidence); evidence/OCR field `0.80`; legal retrieval minimum score `0.5`. When top confidence is below threshold, classification is marked provisional and the agent asks a clarifying question with the top two categories as options.
- Review triggers: low-confidence classification, low-confidence OCR field, unknown food code, draft verification failure, out-of-scope or missing authority. These create `ReviewItem` rows; they never auto-enter training data.

## 5. Active learning workflow

1. Prediction + confidence + model version stored with the case.
2. Uncertain or overridden outputs create a review item (no raw sensitive narrative in the queue by default; only text needed for review, redacted on request).
3. An authorised reviewer (server-side token gate in MVP) labels/corrects the item.
4. The correction is stored separately as reviewer opinion, not truth.
5. Candidates are exported only through an explicit, documented batch with provenance, consent/licence check and de-identification; reviewers approve batch inclusion.
6. Retraining runs offline; a new model version is created only if it passes the evaluation gates below; deployment updates the version pin.
7. Rejected models remain recorded.

## 6. Evaluation gates for any classifier promotion

Provisional gates (to be finalised once a real dataset exists): macro-F1 not lower than the current deployed model minus 1 point; no emergency-adjacent class recall below 0.85 on the held-out set; calibration ECE ≤ 0.10; schema/runtime parity within 1e-3; no regression on the safety benchmark; review sign-off recorded. With the current synthetic bootstrap set these gates are evaluated for engineering readiness only and are **not** evidence of real-world readiness.

## 7. Known limitations and data dependencies

- No licensed real-world labelled corpus, field photographs or food-label image dataset is present. Real accuracy is unmeasured.
- The 20-class baseline trained on a few hundred authored sentences is a smoke-level baseline; per-class test counts are small and confidence intervals would be wide.
- Multimodal quality depends on the external provider and prompt; outputs are treated as unverified observations.
- Legal/food records require qualified human review before launch. The source register supplied is explicitly research starting points.
- Language support beyond English is limited to templates, emergency keywords and whatever the optional model provider produces; it has not been validated by human translators.
