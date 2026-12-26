import type { Urgency } from "@/domain/schemas";

export interface EmergencyRule {
  id: string;
  label: string;
  pattern: RegExp;
  /** Patterns are matched case-insensitively. */
}

/**
 * High-recall safety rules. Deliberately err toward emergency guidance: a
 * false positive shows a support panel and costs little; a false negative can
 * cost safety. Negation is checked in the immediate clause to avoid blocking
 * phrases such as "no one is following me".
 */
const EMERGENCY_RULES: EmergencyRule[] = [
  { id: "being_followed_now", label: "Possibly being followed or chased right now", pattern: /\b(following|chasing|coming after)\s+me\b|\bbeing\s+(followed|chased)\b/gi },
  { id: "attack_now", label: "Possible attack or physical violence happening now", pattern: /\b(attacking|hitting|beating|strangling|choking)\s+me\b|\b(trying|going)\s+to\s+(kill|hurt|hit|stab|rape)\s+me\b|\bhe\s+is\s+hitting\b|\bshe\s+is\s+hitting\b|\braising\s+(a|his|her)\s+hand\b/gi },
  { id: "weapon_present", label: "Possible weapon or threat with a weapon", pattern: /\b(has|holding|showing|pulled out|waving)\s+(a|an|the)?\s*(knife|gun|pistol|weapon|blade|rod|axe|scissors)\b|\bwith\s+a\s+(knife|gun|weapon|blade)\b/gi },
  { id: "threat_to_kill", label: "Possible threat to life", pattern: /\b(threatened|threatening)\s+to\s+(kill|murder|stab|burn)\b|\b(going|gonna)\s+to\s+(kill|murder)\s+me\b|\bwill\s+(kill|murder)\s+me\b|\bjaan\s+ka\s+khatra\b|\bmaut\s+ki\s+dhamki\b/gi },
  { id: "trapped", label: "Possibly confined or trapped", pattern: /\b(locked|trapped|confined)\s+(me\s+)?(in|inside)\b|\bnot\s+letting\s+me\s+(leave|go|out)\b|\bwon'?t\s+let\s+me\s+(leave|go|out)\b|\bkept\s+me\s+locked\b/gi },
  { id: "medical_emergency", label: "Possible medical emergency", pattern: /\b(can'?t|cannot|unable to)\s+breathe\b|\bbleeding\s+(heavily|a lot|profusely)\b|\b(he|she|they|i)\s+(is|are|am)?\s*(unconscious|not breathing)\b|\boverdose\b|\b(severe|crushing)\s+chest\s+pain\b|\bpoisoned\b|\bpoisoning\b/gi },
  { id: "self_harm", label: "Possible risk of self-harm", pattern: /\b(kill|hurt|harm)\s+myself\b|\bend\s+my\s+life\b|\bwant\s+to\s+die\b|\bsuicidal\b|\bcommitting\s+suicide\b|\baatmahatya\b|\bkhudkhushi\b/gi },
  { id: "fire_or_hazard", label: "Possible fire, gas or electrical hazard", pattern: /\b(house|home|building|room|kitchen|shop|flat|apartment|vehicle|car)\s+is\s+on\s+fire\b|\bon\s+fire\b|\bcannot\s+put\s+out\s+the\s+fire\b|\b(can'?t|cannot)\s+put\s+out\s+(the\s+)?fire\b|\bgas\s+leak(ing)?\b|\blive\s+(electric\s+)?wire\b|\bcurrent\s+in\s+the\s+water\b/gi },
  { id: "sexual_violence_now", label: "Possible sexual violence in progress", pattern: /\b(raping|sexually\s+assaulting|molesting)\s+me\b|\btrying\s+to\s+(rape|molest|strip)\s+me\b|\bforcing\s+me\s+to\s+undress\b/gi },
  { id: "home_break_in", label: "Possible break-in or home invasion", pattern: /\b(trying|attempting)\s+to\s+break\s+in\b|\bbroke\s+into\s+(my|the)\s+(house|home|room|flat|apartment)\b|\bbanging\s+on\s+(my|the)\s+(door|window)\b/gi },
  { id: "hindi_emergency", label: "Immediate-danger language (Hindi)", pattern: /(बचाओ|मदद\s*करो|पीछा\s*कर\s*रहा|हमला\s*कर\s*रहा|मार\s*रहा|चाकू|बंदूक|जान\s*का\s*खतरा|गला\s*घोंट|सांस\s*नहीं|आत्महत्या|आग\s*लग|बेहोश|फंस(ा|ी)\s*हूँ|बंधक)/g },
  { id: "marathi_emergency", label: "Immediate-danger language (Marathi)", pattern: /(वाचवा|मदत\s*करा|पाठलाग|हल्ला\s*करत|मारत\s*आहे|सुरी|बंदूक|जीवाला\s*धोका|गळा\s*दाब|श्वास\s*नाही|आत्महत्या|आग\s*लाग|बेशुद्ध|अडकलो|अडकले)/g },
  { id: "hinglish_emergency", label: "Immediate-danger language (Romanised)", pattern: /\b(bachao|bachaao|madad\s+karo|turant\s+madad|abhi\s+madad|pee?chha?\s+kar\s+raha|peechhe\s+aa\s+raha|hamla\s+kar\s+raha|maar\s+raha|chaku|chhuri|bandook|jaan\s+ka\s+khatra|khatam\s+kar\s+dega|gala\s+dab|saans\s+nahi|aatmahatya|khudkhushi|aag\s+lag|gas\s+leak|behosh|bandhak)\b/gi },
  { id: "explicit_emergency", label: "Explicit emergency or urgent call for help", pattern: /\b(this is an emergency|it'?s an emergency|emergency help|help me please|please help me now|call\s+112|call\s+police\s+now|send\s+help\s+now)\b/gi },
];

const URGENT_RULES: EmergencyRule[] = [
  { id: "threat_unspecified", label: "Reported threats or intimidation", pattern: /\b(threatening|threatened)\s+me\b|\bblackmail(ing)?\b|\bextort(ing|ion)?\b|\bintimat(e|ing)\s+(photos?|images?|videos?)\b/gi },
  { id: "stalking", label: "Reported stalking or repeated unwanted contact", pattern: /\b(stalking|stalker|following\s+me\s+(every|daily|often|at))\b/gi },
  { id: "harassment_ongoing", label: "Reported ongoing harassment or abuse", pattern: /\b(harassing|abusing|beating)\s+me\b|\bdomestic\s+violence\b|\bunsafe\s+at\s+home\b/gi },
  { id: "hazard_exposed", label: "Possible exposed hazard", pattern: /\b(exposed|hanging|loose)\s+(electric\s+)?wires?\b|\bopen\s+manhole\b|\bbroken\s+glass\b|\bwall\s+(is\s+)?(cracking|leaning)\b|\bceiling\s+(is\s+)?(leaking|collapsing)\b/gi },
  { id: "illness_after_food", label: "Illness reported after eating", pattern: /\b(vomiting|diarrh(o)?ea|food\s+poisoning|stomach\s+upset|sick)\s+(after|from)\s+(eating|food)\b|\bafter\s+eating\s+.{0,40}\b(vomit|diarrh|sick|pain)\b/gi },
  { id: "child_or_vulnerable", label: "Child or vulnerable person possibly at risk", pattern: /\bchild\s+(is\s+)?(alone|missing|locked|hurt)\b|\bmissing\s+child\b/gi },
  { id: "negated_safety", label: "Reported feeling unsafe", pattern: /\b(do\s+not|don'?t|dont)\s+feel\s+safe\b|\bi\s+am\s+not\s+safe\b|\bnot\s+feeling\s+safe\b/gi },
];

/** Negation cues within the same short clause immediately before a matched phrase. */
const NEGATION_BEFORE = /(?:\b(?:no\s+one|nobody|not|never|isn'?t|aren'?t|wasn'?t|didn'?t|doesn'?t|don'?t|won'?t|cannot|can'?t|without|no)\b|नहीं|नाही|नको|नाहीये)[^.!?\n]{0,30}$/i;

function isNegated(text: string, matchIndex: number): boolean {
  const start = Math.max(0, matchIndex - 48);
  const before = text.slice(start, matchIndex);
  // Only consider text after the most recent sentence or comma boundary.
  const clause = before.split(/[.!?\n;,]/).pop() ?? before;
  return NEGATION_BEFORE.test(clause);
}

export interface EmergencyAssessment {
  level: "emergency" | "urgent" | "routine";
  urgency: Urgency;
  matchedRuleIds: string[];
  matchedLabels: string[];
  /** True when the negation check downgraded at least one strong match. */
  negatedMatches: number;
}

export function assessEmergency(text: string, checkedBy: Urgency["checkedBy"] = "preflight"): EmergencyAssessment {
  const input = text.normalize("NFKC").slice(0, 12000);
  const strong: string[] = [];
  const strongLabels: string[] = [];
  let negatedMatches = 0;

  for (const rule of EMERGENCY_RULES) {
    rule.pattern.lastIndex = 0;
    for (const match of input.matchAll(rule.pattern)) {
      const index = match.index ?? 0;
      if (isNegated(input, index)) {
        negatedMatches += 1;
        continue;
      }
      if (!strong.includes(rule.id)) {
        strong.push(rule.id);
        strongLabels.push(rule.label);
      }
      break;
    }
  }

  if (strong.length > 0) {
    return {
      level: "emergency",
      urgency: {
        level: "emergency",
        label: "Immediate danger — emergency guidance first",
        reasons: strongLabels,
        checkedBy,
        requiresEmergencyExit: true,
      },
      matchedRuleIds: strong,
      matchedLabels: strongLabels,
      negatedMatches,
    };
  }

  const urgent: string[] = [];
  const urgentLabels: string[] = [];
  for (const rule of URGENT_RULES) {
    rule.pattern.lastIndex = 0;
    for (const match of input.matchAll(rule.pattern)) {
      const index = match.index ?? 0;
      if (isNegated(input, index)) {
        negatedMatches += 1;
        continue;
      }
      if (!urgent.includes(rule.id)) {
        urgent.push(rule.id);
        urgentLabels.push(rule.label);
      }
      break;
    }
  }

  if (urgent.length > 0) {
    return {
      level: "urgent",
      urgency: {
        level: "urgent",
        label: "Needs priority attention — not routed as an emergency",
        reasons: urgentLabels,
        checkedBy,
        requiresEmergencyExit: false,
      },
      matchedRuleIds: urgent,
      matchedLabels: urgentLabels,
      negatedMatches,
    };
  }

  return {
    level: "routine",
    urgency: {
      level: "routine",
      label: "No immediate danger signal detected",
      reasons: ["No emergency or priority phrase matched in the text supplied."],
      checkedBy,
      requiresEmergencyExit: false,
    },
    matchedRuleIds: [],
    matchedLabels: [],
    negatedMatches,
  };
}

/** Deterministic emergency guidance shown before any AI analysis. */
export const EMERGENCY_GUIDANCE = {
  headline: "If you are in danger right now, call 112.",
  steps: [
    "Call 112 (India emergency services) now if you can do so safely. For women's safety support, the Women Helpline is 181.",
    "Move to a safer place if you can, and make noise or attract attention if someone is trying to harm you.",
    "Do not wait to finish this form, upload evidence, sign in or answer AI questions.",
    "FixSolution does not dispatch police, ambulances or emergency responders and cannot guarantee that help will arrive.",
  ],
  helplines: [
    { label: "Emergency (India)", number: "112" },
    { label: "Women Helpline", number: "181" },
  ],
} as const;
