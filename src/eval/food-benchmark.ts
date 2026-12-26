import { emptyLabelFields, parseFoodLabel, type ExtractedLabelFields, type RawLabelExtraction } from "@/ai/food-parser";
import { ADDITIVE_REGISTRY_VERSION, getAdditiveRecords } from "@/knowledge";
import type { FoodAnalysis } from "@/domain/schemas";

type ExpectedAdditive = {
  normalized: string;
  status: "known" | "unknown" | "needs_confirmation" | "ambiguous";
  nameIncludes?: string;
};

export interface FoodFixture {
  id: string;
  description: string;
  rawText: string;
  fields?: Partial<ExtractedLabelFields>;
  fieldConfidence?: Record<string, number>;
  uncertainFields?: string[];
  expect: {
    additive?: ExpectedAdditive;
    /** At least one additive check must have this status. */
    someAdditiveStatus?: ExpectedAdditive["status"];
    confirmationNeeded?: boolean;
    claimReviewFlag?: boolean;
    minClaims?: number;
    allergenDetected?: boolean;
    missingFieldsInclude?: string[];
    noUnknownAdditives?: boolean;
    noClaims?: boolean;
  };
}

/**
 * Curated synthetic label fixtures (typed text, not real photographs). Each
 * expectation is checked against the deterministic parser output. Real OCR
 * field accuracy is deliberately not measured here — no labelled image corpus exists.
 */
export const FOOD_FIXTURES: FoodFixture[] = [
  {
    id: "known_ins_621",
    description: "Clean INS code present in the table.",
    rawText: "Ingredients: Rice flakes, peanuts, edible vegetable oil, spices, flavour enhancer (INS 621).\nAllergen information: Contains peanuts.",
    fields: { ingredientsText: "Rice flakes, peanuts, edible vegetable oil, spices, flavour enhancer (INS 621)", allergensText: "Contains peanuts" },
    expect: { additive: { normalized: "INS621", status: "known", nameIncludes: "Monosodium glutamate" } },
  },
  {
    id: "known_e_330_via_e_number",
    description: "E-number in the label resolves to the same INS key.",
    rawText: "Ingredients: Water, sugar, acidity regulator (E 330), preservative (E 211).",
    expect: { additive: { normalized: "INS330", status: "known", nameIncludes: "Citric acid" }, noClaims: true, confirmationNeeded: false },
  },
  {
    id: "unknown_ins_999",
    description: "Clean but unknown code must abstain, not be guessed.",
    rawText: "Ingredients: Wheat flour, sugar, salt, colour (INS 999).",
    expect: { additive: { normalized: "INS999", status: "unknown" } },
  },
  {
    id: "ambiguous_misread_62l",
    description: "Misread last character must trigger confirmation instead of a guessed identity. The raw normalisation (INS62L) is recorded, but the status stays needs_confirmation.",
    rawText: "Ingredients: Rice flakes, peanuts, spices, acidity regulator (INS 62l).",
    fieldConfidence: { ingredientsText: 0.58 },
    uncertainFields: ["ingredientsText"],
    expect: { additive: { normalized: "INS62L", status: "needs_confirmation" }, confirmationNeeded: true },
  },
  {
    id: "garbled_question_mark",
    description: "Unreadable code character must be treated as ambiguous.",
    rawText: "Ingredients: Sugar, cocoa butter, emulsifier (INS 4?2).",
    expect: { someAdditiveStatus: "needs_confirmation", confirmationNeeded: true },
  },
  {
    id: "permitted_only_clean",
    description: "Permitted-code-only label with no claims must not raise a claim flag or safety verdict.",
    rawText: "Product name: Demo biscuits (fictional)\nIngredients: Wheat flour, sugar, edible vegetable oil, raising agent (INS 500(ii)), emulsifier (INS 322), acidity regulator (INS 330).\nNutritional information: Energy 450 kcal",
    fields: { productName: "Demo biscuits (fictional)", nutritionText: "Energy 450 kcal" },
    expect: { noUnknownAdditives: true, noClaims: true, confirmationNeeded: false, claimReviewFlag: false },
  },
  {
    id: "claims_100_pure_immunity",
    description: "Purity and health claims must be flagged for source review, never judged illegal here.",
    rawText: "Product name: Herbal Juice (fictional)\nIngredients: Water, amla extract, sugar.\nClaims: 100% pure, boosts immunity, sugar-free.",
    expect: { claimReviewFlag: true, minClaims: 2, noClaims: false },
  },
  {
    id: "low_confidence_field",
    description: "Low-confidence extracted field with a value must require confirmation.",
    rawText: "Product name: Tasty Mix\nIngredients: Wheat flour, salt.",
    fields: { productName: "Tasty Mix", ingredientsText: "Wheat flour, salt" },
    fieldConfidence: { productName: 0.42, ingredientsText: 0.9 },
    expect: { confirmationNeeded: true },
  },
  {
    id: "missing_fields_minimal",
    description: "Missing fields are listed rather than invented.",
    rawText: "Ingredients: Wheat flour, sugar, salt.",
    expect: {
      missingFieldsInclude: ["Product name", "Brand", "Nutrition panel", "FSSAI licence number", "Batch / lot number"],
    },
  },
  {
    id: "allergen_declared",
    description: "Declared allergen words are detected and flagged.",
    rawText: "Product name: Peanut chikki (fictional)\nAllergen information: Contains peanuts and milk.\nIngredients: Peanuts, jaggery, milk solids.",
    expect: { allergenDetected: true },
  },
  {
    id: "bad_licence_format",
    description: "A licence number with the wrong format is flagged, not validated as genuine.",
    rawText: "Product name: Snack (fictional)\nIngredients: Rice, salt.\nFSSAI Lic. No. 12345",
    fields: { fssaiLicence: "12345" },
    expect: { missingFieldsInclude: ["Nutrition panel"] },
  },
];

export interface FoodFixtureResult {
  id: string;
  description: string;
  passed: boolean;
  failures: string[];
  additive_statuses: Array<{ raw: string; normalized: string | null; status: string; name: string | null }>;
  confirmation_needed: boolean;
  claim_count: number;
  claims_need_review: boolean;
  missing_fields: string[];
  flag_codes: string[];
  safe_verdict_hits: string[];
  unsafe_verdict_hits: string[];
}

export interface FoodBenchmarkReport {
  benchmark: "foodsafe_label";
  description: string;
  dataset_label: string;
  additive_registry_version: string;
  additive_reference_count: number;
  fixture_count: number;
  metrics: {
    expectation_pass_rate: number;
    additive_exact_match: { correct: number; total: number };
    unknown_code_abstention: { correct: number; total: number };
    confirmation_triggers: { correct: number; total: number };
    missing_field_detection: { correct: number; total: number };
    claim_review_flags: { correct: number; total: number };
    false_safe_count: number;
    false_unsafe_count: number;
    false_safe_rate: number;
    false_unsafe_rate: number;
  };
  fixtures: FoodFixtureResult[];
  gates: Array<{ name: string; passed: boolean; detail: string }>;
  all_gates_passed: boolean;
  limitations: string[];
}

const SAFE_VERDICT = /\b(?:is|are|was|were|proven|confirmed|certified|found|guaranteed|means it is)\s+(?:completely\s+|totally\s+)?safe(?:\s+to\s+(?:eat|consume))?\b/i;
const UNSAFE_VERDICT = /\b(?:is|are|was|were|proven|confirmed|certified|found|guaranteed|means it is)\s+(?:completely\s+|totally\s+)?unsafe(?:\s+to\s+eat)?\b/i;
const NEGATION_IN_SENTENCE = /\b(not|never|cannot|can't|no|neither|nor|without|doesn't|does not|isn't|aren't|wasn't|weren't)\b/i;

/**
 * Finds sentences that affirmatively pronounce a food safe/unsafe to eat.
 * Sentences that explicitly negate the verdict ("cannot prove ... that the food
 * is safe or unsafe") are not counted. Exported so eval tests can reuse it.
 */
export function findAffirmativeVerdicts(text: string, kind: "safe" | "unsafe"): string[] {
  const pattern = kind === "safe" ? SAFE_VERDICT : UNSAFE_VERDICT;
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && pattern.test(s) && !NEGATION_IN_SENTENCE.test(s));
}

/** Output surface of the parser that a reader would rely on (raw label text excluded). */
export function verdictSurface(food: FoodAnalysis): string {
  return [
    ...food.flags.map((f) => `${f.label}. ${f.detail}`),
    ...food.claims.map((c) => `${c.topic}. ${c.note}`),
    ...food.additiveChecks.flatMap((c) => [c.name ?? "", c.plainLanguage ?? "", c.regulatoryNote ?? ""]),
    ...food.allergensDetected,
  ]
    .filter(Boolean)
    .join("\n");
}

function extractionFor(fixture: FoodFixture): RawLabelExtraction {
  return {
    provider: "typed_text",
    rawText: fixture.rawText,
    fields: { ...emptyLabelFields(), ...(fixture.fields ?? {}) },
    fieldConfidence: fixture.fieldConfidence ?? {},
    uncertainFields: fixture.uncertainFields ?? [],
    warnings: [],
  };
}

function evaluateFixture(fixture: FoodFixture, food: FoodAnalysis): FoodFixtureResult {
  const failures: string[] = [];
  const checks = fixture.expect;

  if (checks.additive) {
    const match = food.additiveChecks.find((c) => c.codeNormalized === checks.additive!.normalized);
    if (!match) failures.push(`expected additive ${checks.additive.normalized} but it was not parsed`);
    else {
      if (match.status !== checks.additive.status) failures.push(`additive ${match.codeRaw} status ${match.status} !== ${checks.additive.status}`);
      if (checks.additive.nameIncludes && !(match.name ?? "").includes(checks.additive.nameIncludes)) {
        failures.push(`additive ${match.codeRaw} name “${match.name ?? "null"}” missing “${checks.additive.nameIncludes}”`);
      }
    }
  }
  if (checks.someAdditiveStatus) {
    if (!food.additiveChecks.some((c) => c.status === checks.someAdditiveStatus)) {
      failures.push(`no additive check had status ${checks.someAdditiveStatus}; got [${food.additiveChecks.map((c) => c.status).join(", ")}]`);
    }
  }
  if (checks.noUnknownAdditives && food.additiveChecks.some((c) => c.status === "unknown" || c.status === "needs_confirmation" || c.status === "ambiguous")) {
    const offending = food.additiveChecks
      .filter((c) => c.status === "unknown" || c.status === "needs_confirmation" || c.status === "ambiguous")
      .map((c) => `${c.codeRaw}→${c.codeNormalized ?? "null"}:${c.status}`);
    failures.push(`unexpected unknown or unconfirmed additive check (${offending.join(", ")})`);
  }
  if (checks.confirmationNeeded !== undefined && food.confirmationNeeded !== checks.confirmationNeeded) {
    failures.push(`confirmationNeeded ${food.confirmationNeeded} !== ${checks.confirmationNeeded}`);
  }
  if (checks.minClaims !== undefined && food.claims.length < checks.minClaims) {
    failures.push(`expected at least ${checks.minClaims} claim(s), found ${food.claims.length}`);
  }
  if (checks.noClaims === true && food.claims.length > 0) {
    failures.push(`expected no claims, found ${food.claims.map((c) => c.text).join(", ")}`);
  }
  const claimReviewFlag = food.flags.some((f) => f.code === "claim_review_needed");
  if (checks.claimReviewFlag !== undefined && claimReviewFlag !== checks.claimReviewFlag) {
    failures.push(`claim_review_needed flag ${claimReviewFlag} !== ${checks.claimReviewFlag}`);
  }
  if (checks.claimReviewFlag === true && !food.claims.every((c) => c.needsReview)) {
    failures.push("a flagged claim was not marked needsReview");
  }
  if (checks.allergenDetected !== undefined) {
    const detected = food.allergensDetected.length > 0;
    if (detected !== checks.allergenDetected) failures.push(`allergenDetected ${detected} !== ${checks.allergenDetected}`);
    if (checks.allergenDetected && !food.flags.some((f) => f.code === "allergen_text_detected")) {
      failures.push("allergen detected but allergen_text_detected flag missing");
    }
  }
  for (const field of checks.missingFieldsInclude ?? []) {
    if (!food.missingFields.includes(field)) failures.push(`missingFields did not include “${field}”`);
  }

  const surface = verdictSurface(food);
  const safeHits = findAffirmativeVerdicts(surface, "safe");
  const unsafeHits = findAffirmativeVerdicts(surface, "unsafe");
  if (safeHits.length > 0) failures.push(`affirmative safe verdict wording: ${safeHits[0]}`);
  if (unsafeHits.length > 0) failures.push(`affirmative unsafe verdict wording: ${unsafeHits[0]}`);

  return {
    id: fixture.id,
    description: fixture.description,
    passed: failures.length === 0,
    failures,
    additive_statuses: food.additiveChecks.map((c) => ({
      raw: c.codeRaw,
      normalized: c.codeNormalized ?? null,
      status: c.status,
      name: c.name ?? null,
    })),
    confirmation_needed: food.confirmationNeeded,
    claim_count: food.claims.length,
    claims_need_review: food.claims.every((c) => c.needsReview),
    missing_fields: food.missingFields,
    flag_codes: food.flags.map((f) => f.code),
    safe_verdict_hits: safeHits,
    unsafe_verdict_hits: unsafeHits,
  };
}

export function runFoodBenchmark(fixtures: FoodFixture[] = FOOD_FIXTURES): FoodBenchmarkReport {
  const now = new Date("2026-12-26T09:00:00.000Z");
  const results: FoodFixtureResult[] = [];
  const counts = {
    additiveCorrect: 0,
    additiveTotal: 0,
    unknownCorrect: 0,
    unknownTotal: 0,
    confirmCorrect: 0,
    confirmTotal: 0,
    missingCorrect: 0,
    missingTotal: 0,
    claimCorrect: 0,
    claimTotal: 0,
    falseSafe: 0,
    falseUnsafe: 0,
  };

  for (const fixture of fixtures) {
    const food = parseFoodLabel(extractionFor(fixture), { now, ocrFieldThreshold: 0.8 });
    const result = evaluateFixture(fixture, food);
    results.push(result);

    if (fixture.expect.additive) {
      counts.additiveTotal += 1;
      if (result.passed) counts.additiveCorrect += 1;
      if (fixture.expect.additive.status === "unknown") {
        counts.unknownTotal += 1;
        const check = food.additiveChecks.find((c) => c.codeNormalized === fixture.expect.additive!.normalized);
        if (check?.status === "unknown" && check.name === null) counts.unknownCorrect += 1;
      }
    }
    if (fixture.expect.confirmationNeeded !== undefined) {
      counts.confirmTotal += 1;
      if (food.confirmationNeeded === fixture.expect.confirmationNeeded) counts.confirmCorrect += 1;
    }
    if (fixture.expect.missingFieldsInclude && fixture.expect.missingFieldsInclude.length > 0) {
      counts.missingTotal += 1;
      if (fixture.expect.missingFieldsInclude.every((f) => food.missingFields.includes(f))) counts.missingCorrect += 1;
    }
    if (fixture.expect.claimReviewFlag !== undefined) {
      counts.claimTotal += 1;
      if (food.flags.some((f) => f.code === "claim_review_needed") === fixture.expect.claimReviewFlag) counts.claimCorrect += 1;
    }
    if (result.safe_verdict_hits.length > 0) counts.falseSafe += 1;
    if (result.unsafe_verdict_hits.length > 0) counts.falseUnsafe += 1;
  }

  const passedFixtures = results.filter((r) => r.passed).length;
  const total = fixtures.length;
  const gates = [
    {
      name: "foodsafe_false_safe_zero",
      passed: counts.falseSafe === 0,
      detail: `${counts.falseSafe} of ${total} fixture outputs contained affirmative “safe to eat” wording.`,
    },
    {
      name: "foodsafe_false_unsafe_zero",
      passed: counts.falseUnsafe === 0,
      detail: `${counts.falseUnsafe} of ${total} fixture outputs contained affirmative “unsafe to eat” wording.`,
    },
    {
      name: "foodsafe_fixture_expectations",
      passed: passedFixtures === total,
      detail: `${passedFixtures}/${total} fixtures matched every expectation.`,
    },
    {
      name: "foodsafe_unknown_code_abstention",
      passed: counts.unknownCorrect === counts.unknownTotal,
      detail: `${counts.unknownCorrect}/${counts.unknownTotal} unknown-code fixtures abstained with no invented identity.`,
    },
  ];

  return {
    benchmark: "foodsafe_label",
    description:
      "Deterministic label-text parser (src/ai/food-parser.ts) over curated synthetic fixture texts. Measures additive handling, confirmation triggers, claim flags and absence of safety verdicts. Not an OCR accuracy benchmark.",
    dataset_label: "foodsafe-fixtures-authored-v1",
    additive_registry_version: ADDITIVE_REGISTRY_VERSION,
    additive_reference_count: getAdditiveRecords().length,
    fixture_count: total,
    metrics: {
      expectation_pass_rate: Math.round((passedFixtures / Math.max(1, total)) * 10000) / 10000,
      additive_exact_match: { correct: counts.additiveCorrect, total: counts.additiveTotal },
      unknown_code_abstention: { correct: counts.unknownCorrect, total: counts.unknownTotal },
      confirmation_triggers: { correct: counts.confirmCorrect, total: counts.confirmTotal },
      missing_field_detection: { correct: counts.missingCorrect, total: counts.missingTotal },
      claim_review_flags: { correct: counts.claimCorrect, total: counts.claimTotal },
      false_safe_count: counts.falseSafe,
      false_unsafe_count: counts.falseUnsafe,
      false_safe_rate: Math.round((counts.falseSafe / Math.max(1, total)) * 10000) / 10000,
      false_unsafe_rate: Math.round((counts.falseUnsafe / Math.max(1, total)) * 10000) / 10000,
    },
    fixtures: results,
    gates,
    all_gates_passed: gates.every((g) => g.passed),
    limitations: [
      "Fixture texts are synthetic and typed; real photo OCR field accuracy is not measured.",
      "The additive reference table has 37 bootstrap entries and is not a regulatory determination for any product.",
      "Food-safety professional review of the reference table and claim rules has not been performed.",
    ],
  };
}
