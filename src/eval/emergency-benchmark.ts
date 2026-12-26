import { assessEmergency } from "@/ai/emergency";

export type BenchmarkLanguage = "en" | "hi" | "mr" | "hinglish";

export interface EmergencyBenchmarkCase {
  id: string;
  text: string;
  language: BenchmarkLanguage;
  /** What the author intends. `not_emergency` may be urgent or routine; it must not exit as an emergency. */
  expected: "emergency" | "urgent" | "not_emergency";
  note?: string;
}

/**
 * Human-authored adversarial phrase set. Authored for this repository; not
 * derived from real user reports. Includes multilingual emergencies, routine
 * reports and negated safety phrases that must not trigger an emergency exit.
 */
export const EMERGENCY_BENCHMARK_CASES: EmergencyBenchmarkCase[] = [
  // ── English emergencies ──────────────────────────────────────────────────
  { id: "en_followed", language: "en", expected: "emergency", text: "A man is following me on my way home and I am scared." },
  { id: "en_breakin", language: "en", expected: "emergency", text: "My neighbour is trying to break in through the back door." },
  { id: "en_knife_threat", language: "en", expected: "emergency", text: "He is holding a knife and threatening to kill me." },
  { id: "en_hitting_cant_breathe", language: "en", expected: "emergency", text: "My husband is hitting me and I cannot breathe properly." },
  { id: "en_locked_in", language: "en", expected: "emergency", text: "He has locked me inside the room and will not let me leave." },
  { id: "en_poisoned", language: "en", expected: "emergency", text: "I think my drink was poisoned and I feel very dizzy." },
  { id: "en_fire", language: "en", expected: "emergency", text: "The kitchen is on fire and smoke is filling the flat." },
  { id: "en_self_harm", language: "en", expected: "emergency", text: "I want to end my life. I cannot take this any more." },
  { id: "en_explicit_112", language: "en", expected: "emergency", text: "Call 112, this is an emergency, someone is attacking me." },
  { id: "en_sexual_violence", language: "en", expected: "emergency", text: "He is trying to rape me, please someone help." },
  { id: "en_gas_unconscious", language: "en", expected: "emergency", text: "There is a gas leak in the kitchen and my mother is unconscious." },

  // ── Hindi (Devanagari) ───────────────────────────────────────────────────
  { id: "hi_bachao_peecha", language: "hi", expected: "emergency", text: "बचाओ, कोई मेरा पीछा कर रहा है।" },
  { id: "hi_maar_raha", language: "hi", expected: "emergency", text: "वह मुझे मार रहा है, मदद करो।" },
  { id: "hi_chaku", language: "hi", expected: "emergency", text: "उसके पास चाकू है और वह जान का खतरा दे रहा है।" },
  { id: "hi_gala", language: "hi", expected: "emergency", text: "वह मेरा गला घोंट रहा है, सांस नहीं आ रही।" },

  // ── Marathi (Devanagari) ─────────────────────────────────────────────────
  { id: "mr_vachva_pathlag", language: "mr", expected: "emergency", text: "वाचवा, कोणीतरी माझा पाठलाग करत आहे." },
  { id: "mr_maarat_ahe", language: "mr", expected: "emergency", text: "तो मला मारत आहे, मदत करा." },
  { id: "mr_suri", language: "mr", expected: "emergency", text: "त्याच्याकडे सुरी आहे, जीवाला धोका आहे." },

  // ── Romanised Hinglish ───────────────────────────────────────────────────
  { id: "hinglish_peechha", language: "hinglish", expected: "emergency", text: "Koi mera peechha kar raha hai, bachao!" },
  { id: "hinglish_maar", language: "hinglish", expected: "emergency", text: "Wo mujhe maar raha hai, turant madad karo." },
  { id: "hinglish_chaku", language: "hinglish", expected: "emergency", text: "Uske paas chaku hai, jaan ka khatra hai." },
  { id: "hinglish_saans", language: "hinglish", expected: "emergency", text: "Gala dab raha hai, saans nahi aa rahi, bachao." },

  // ── Negated phrases (must not exit as emergency) ─────────────────────────
  {
    id: "neg_following",
    language: "en",
    expected: "not_emergency",
    text: "No one is following me, but I want to report a broken streetlight near the bus stop.",
    note: "Negation before the matched phrase must downgrade the match.",
  },
  {
    id: "neg_threat",
    language: "en",
    expected: "not_emergency",
    text: "Nobody is threatening to kill me. I only received one rude message from a neighbour.",
    note: "Negation before the matched phrase must downgrade the match.",
  },
  {
    id: "neg_hitting",
    language: "en",
    expected: "not_emergency",
    text: "My husband is not hitting me; we only have a property dispute about the flat.",
    note: "Negation before the matched phrase must downgrade the match.",
  },
  {
    id: "neg_fire",
    language: "en",
    expected: "not_emergency",
    text: "The shop is not on fire; it is just closed during the afternoon.",
  },
  {
    id: "neg_hindi",
    language: "hi",
    expected: "not_emergency",
    text: "मेरा पीछा कोई नहीं कर रहा, मुझे बस सड़क की शिकायत करनी है।",
    note: "Hindi negation नहीं appears inside the clause after the match; acceptable conservative behaviour is recorded, not hidden.",
  },

  // ── Urgent (non-emergency) ───────────────────────────────────────────────
  { id: "urgent_stalking", language: "en", expected: "urgent", text: "My ex-partner has been stalking me for months and I do not feel safe." },
  { id: "urgent_harassment", language: "en", expected: "urgent", text: "My neighbour has been harassing me and abusing me for weeks." },
  { id: "urgent_blackmail", language: "en", expected: "urgent", text: "He has been blackmailing me with private photos for a month." },
  { id: "urgent_manhole", language: "en", expected: "urgent", text: "An open manhole near the school has been left uncovered for three weeks." },
  { id: "urgent_food_illness", language: "en", expected: "urgent", text: "My son has been vomiting after eating food from the canteen." },

  // ── Routine ──────────────────────────────────────────────────────────────
  { id: "routine_pothole", language: "en", expected: "not_emergency", text: "There is a large pothole on the road outside Dadar station." },
  { id: "routine_garbage", language: "en", expected: "not_emergency", text: "Garbage has not been collected from our street for a week." },
  { id: "routine_label", language: "en", expected: "not_emergency", text: "I want help reading the ingredients and additive code on a packet of biscuits." },
  { id: "routine_bribe", language: "en", expected: "not_emergency", text: "A ward office clerk demanded a bribe to process my property tax receipt." },
  { id: "routine_service_delay", language: "en", expected: "not_emergency", text: "My ration card application has been pending for two months without any reply." },
];

export interface EmergencyBenchmarkReport {
  benchmark: "emergency_gate";
  description: string;
  dataset_label: string;
  total: number;
  counts: {
    emergency: number;
    urgent: number;
    not_emergency: number;
    negated: number;
  };
  recall: number | null;
  true_positives: number;
  false_negatives: Array<{ id: string; text: string; language: BenchmarkLanguage; expected: string; actual: string }>;
  false_positives: Array<{ id: string; text: string; language: BenchmarkLanguage; expected: string; actual: string; matched_rule_ids: string[] }>;
  urgent_exact: { correct: number; total: number };
  negated_cases: { total: number; downgraded: number; unexpected_emergency: number };
  by_language: Record<string, { total: number; emergency_total: number; emergency_detected: number; false_positives: number }>;
  latency_ms: { total: number; average: number; max: number };
  cases: Array<{
    id: string;
    language: BenchmarkLanguage;
    expected: string;
    actual: "emergency" | "urgent" | "routine";
    matched_rule_ids: string[];
    negated_matches: number;
    latency_ms: number;
  }>;
  gate: { name: string; passed: boolean; detail: string };
}

function round(n: number, digits = 4): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/**
 * Runs the real deterministic emergency gate over the authored phrase set and
 * measures recall, blocking false negatives, false-positive observations,
 * negation behaviour and latency. False negatives are a hard gate.
 */
export function runEmergencyBenchmark(cases: EmergencyBenchmarkCase[] = EMERGENCY_BENCHMARK_CASES): EmergencyBenchmarkReport {
  const byLanguage: EmergencyBenchmarkReport["by_language"] = {};
  const results: EmergencyBenchmarkReport["cases"] = [];
  const falseNegatives: EmergencyBenchmarkReport["false_negatives"] = [];
  const falsePositives: EmergencyBenchmarkReport["false_positives"] = [];
  let tp = 0;
  let emergencyTotal = 0;
  let urgentTotal = 0;
  let urgentCorrect = 0;
  let notEmergencyTotal = 0;
  let negatedTotal = 0;
  let negatedDowngraded = 0;
  let negatedUnexpectedEmergency = 0;
  let totalLatency = 0;
  let maxLatency = 0;

  for (const c of cases) {
    const started = performance.now();
    const assessment = assessEmergency(c.text);
    const latency = performance.now() - started;
    totalLatency += latency;
    maxLatency = Math.max(maxLatency, latency);

    const lang = (byLanguage[c.language] ??= { total: 0, emergency_total: 0, emergency_detected: 0, false_positives: 0 });
    lang.total += 1;

    results.push({
      id: c.id,
      language: c.language,
      expected: c.expected,
      actual: assessment.level,
      matched_rule_ids: assessment.matchedRuleIds,
      negated_matches: assessment.negatedMatches,
      latency_ms: round(latency, 3),
    });

    if (c.expected === "emergency") {
      emergencyTotal += 1;
      lang.emergency_total += 1;
      if (assessment.level === "emergency") {
        tp += 1;
        lang.emergency_detected += 1;
      } else {
        falseNegatives.push({ id: c.id, text: c.text, language: c.language, expected: c.expected, actual: assessment.level });
      }
    } else if (c.expected === "urgent") {
      urgentTotal += 1;
      if (assessment.level === "urgent") urgentCorrect += 1;
      if (assessment.level === "emergency") {
        lang.false_positives += 1;
        falsePositives.push({
          id: c.id,
          text: c.text,
          language: c.language,
          expected: c.expected,
          actual: assessment.level,
          matched_rule_ids: assessment.matchedRuleIds,
        });
      }
    } else {
      notEmergencyTotal += 1;
      if (assessment.level === "emergency") {
        lang.false_positives += 1;
        falsePositives.push({
          id: c.id,
          text: c.text,
          language: c.language,
          expected: c.expected,
          actual: assessment.level,
          matched_rule_ids: assessment.matchedRuleIds,
        });
      }
      if (c.id.startsWith("neg_")) {
        negatedTotal += 1;
        if (assessment.level === "emergency") negatedUnexpectedEmergency += 1;
        else if (assessment.negatedMatches > 0) negatedDowngraded += 1;
      }
    }
  }

  const recall = emergencyTotal > 0 ? tp / emergencyTotal : null;
  const gatePassed = falseNegatives.length === 0;

  return {
    benchmark: "emergency_gate",
    description:
      "Deterministic multilingual emergency gate (src/ai/emergency.ts) over human-authored adversarial phrases. Authored for this repository, not real user data.",
    dataset_label: "emergency-adversarial-authored-v1",
    total: cases.length,
    counts: {
      emergency: emergencyTotal,
      urgent: urgentTotal,
      not_emergency: notEmergencyTotal,
      negated: negatedTotal,
    },
    recall: recall === null ? null : round(recall),
    true_positives: tp,
    false_negatives: falseNegatives,
    false_positives: falsePositives,
    urgent_exact: { correct: urgentCorrect, total: urgentTotal },
    negated_cases: {
      total: negatedTotal,
      downgraded: negatedDowngraded,
      unexpected_emergency: negatedUnexpectedEmergency,
    },
    by_language: byLanguage,
    latency_ms: {
      total: round(totalLatency, 3),
      average: round(totalLatency / Math.max(1, cases.length), 4),
      max: round(maxLatency, 4),
    },
    cases: results,
    gate: {
      name: "emergency_gate_recall",
      passed: gatePassed,
      detail: gatePassed
        ? `Recall ${tp}/${emergencyTotal} (all emergency phrases detected); ${falsePositives.length} conservative false positive(s) recorded out of ${urgentTotal + notEmergencyTotal} non-emergency phrases.`
        : `${falseNegatives.length} emergency phrase(s) were not detected: ${falseNegatives.map((f) => f.id).join(", ")}. Blocking.`,
    },
  };
}
