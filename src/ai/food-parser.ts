import {
  findAdditiveByKey,
  lookupAdditive,
  normaliseAdditiveCode,
} from "@/knowledge";
import type { AdditiveCheck, FoodAnalysis } from "@/domain/schemas";

export interface ExtractedLabelFields {
  productName: string | null;
  brand: string | null;
  ingredientsText: string | null;
  allergensText: string | null;
  nutritionText: string | null;
  netQuantity: string | null;
  fssaiLicence: string | null;
  batch: string | null;
  dateMark: string | null;
  claimsText: string | null;
}

export interface RawLabelExtraction {
  provider: FoodAnalysis["provider"];
  rawText: string;
  fields: ExtractedLabelFields;
  fieldConfidence: Record<string, number>;
  uncertainFields?: string[];
  warnings?: string[];
  labelEvidenceId?: string | null;
}

export interface FoodParseOptions {
  ocrFieldThreshold?: number;
  now?: Date;
  labelEvidenceId?: string | null;
}

const EMPTY_FIELDS: ExtractedLabelFields = {
  productName: null,
  brand: null,
  ingredientsText: null,
  allergensText: null,
  nutritionText: null,
  netQuantity: null,
  fssaiLicence: null,
  batch: null,
  dateMark: null,
  claimsText: null,
};

function clean(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Match prefixed additive codes, including common OCR confusions, without guessing silently. */
export function extractAdditiveMentions(text: string): Array<{
  raw: string;
  key: string | null;
  confidence: number;
  ambiguous: boolean;
}> {
  const found: Array<{ raw: string; key: string | null; confidence: number; ambiguous: boolean }> = [];
  const seen = new Set<string>();
  const regex = /\b(?:INS|E)\s*[-–—]?\s*([0-9OoIlSsB?]{2,4})(?:\s*(\([ivxIVX]+\)))?(?!\w)/g;
  for (const match of text.matchAll(regex)) {
    const raw = match[0].replace(/\s+/g, " ").trim();
    const numberRaw = match[1] ?? "";
    const suffix = (match[2] ?? "").toUpperCase();
    const hasGarbled = /[OoIlSsB?]/.test(numberRaw);
    const mapped = numberRaw
      .replace(/[Oo]/g, "0")
      .replace(/[Il]/g, "1")
      .replace(/[Ss]/g, "5")
      .replace(/[B]/g, "8");
    let key: string | null = null;
    let confidence = 0.96;
    let ambiguous = false;
    if (!mapped.includes("?") && /^\d{2,4}$/.test(mapped)) {
      key = normaliseAdditiveCode(`INS ${mapped}${suffix}`);
      // Unknown but clean codes are "unknown" knowledge, not ambiguous OCR.
      if (hasGarbled) {
        confidence = 0.58;
        ambiguous = true;
      }
    } else {
      confidence = 0.4;
      ambiguous = true;
    }
    const dedupe = `${raw}|${key ?? "null"}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    found.push({ raw, key, confidence, ambiguous });
  }
  return found;
}

const ALLERGEN_TERMS: Array<{ label: string; pattern: RegExp }> = [
  { label: "milk / dairy", pattern: /\b(milk|dairy|whey|casein|caseinate|butter|ghee|cream|cheese|curd|yoghurt|yogurt)\b/i },
  { label: "wheat / gluten", pattern: /\b(wheat|gluten|maida|atta|semolina|barley|rye|oats)\b/i },
  { label: "soy", pattern: /\b(soy|soya|soybean)\b/i },
  { label: "peanut", pattern: /\b(peanut|groundnut|moongphali)\b/i },
  { label: "tree nuts", pattern: /\b(almond|cashew|pistachio|walnut|hazelnut|brazil nut|macadamia|tree nut)\b/i },
  { label: "egg", pattern: /\b(egg|albumen|ovalbumin)\b/i },
  { label: "fish", pattern: /\b(fish|anchovy|salmon|tuna|mackerel)\b/i },
  { label: "crustacean / shellfish", pattern: /\b(prawn|shrimp|crab|lobster|crustacean|shellfish)\b/i },
  { label: "sesame", pattern: /\b(sesame|til|tahini)\b/i },
  { label: "mustard", pattern: /\b(mustard|sarson|rai)\b/i },
  { label: "sulphites", pattern: /\b(sulphite|sulfite|sulphur dioxide|sulfur dioxide|metabisulphite|metabisulfite)\b/i },
  { label: "lupin", pattern: /\b(lupin)\b/i },
  { label: "celery", pattern: /\b(celery)\b/i },
];

const CLAIM_RULES: Array<{ label: string; pattern: RegExp; topic: string; note: string }> = [
  {
    label: "natural claim",
    pattern: /\b(100%\s*natural|all\s*natural|natural)\b/i,
    topic: "Natural claim",
    note: "Needs review against the FSSAI Advertising and Claims Regulations and the Labelling and Display Regulations. A 'natural' claim is not automatically compliant or misleading; product type, processing and current rules matter.",
  },
  {
    label: "no preservatives claim",
    pattern: /\b(no\s+(added\s+)?preservatives?|preservative[-\s]?free)\b/i,
    topic: "Preservative-free claim",
    note: "Needs review: compare the claim with the declared ingredients and additive list, and check the conditions for such a claim in current FSSAI rules.",
  },
  {
    label: "sugar claim",
    pattern: /\b(sugar[-\s]?free|no\s+added\s+sugar|zero\s+sugar|low\s+sugar)\b/i,
    topic: "Sugar-related claim",
    note: "Needs review: nutrition claims usually depend on defined conditions and the nutrition panel. Check current FSSAI claim rules and the declared values.",
  },
  {
    label: "health or disease claim",
    pattern: /\b(immunity|cures?|treats?|prevents?\s+(cancer|diabetes|disease|illness)|anti[-\s]?cancer|boosts?\s+immunity|good\s+for\s+(heart|diabetes|bp)|detox|weight\s+loss)\b/i,
    topic: "Health or disease-related claim",
    note: "Needs review: health claims and claims to prevent, treat or cure disease are tightly restricted. This platform cannot decide whether the claim is lawful; a food-safety professional or FSSAI reference is needed. It is not medical advice.",
  },
  {
    label: "nutrition claim",
    pattern: /\b(high\s+(in\s+)?(protein|fibre|fiber|calcium|iron|vitamins?)|source\s+of\s+(protein|fibre|fiber|calcium|iron|vitamins?)|low\s+fat|low\s+sodium|fortified)\b/i,
    topic: "Nutrition claim",
    note: "Needs review: nutrition claims depend on defined thresholds and the nutrition panel. Check the declared values against current FSSAI rules.",
  },
  {
    label: "organic claim",
    pattern: /\b(organic)\b/i,
    topic: "Organic claim",
    note: "Needs review: organic claims may require certification and traceability under applicable rules. A label alone does not prove organic status.",
  },
  {
    label: "purity or freshness claim",
    pattern: /\b(100%\s*pure|pure|farm[-\s]?fresh|fresh)\b/i,
    topic: "Purity or freshness claim",
    note: "Needs review: marketing language may be acceptable in context or may need qualification. Check it against current FSSAI claim rules and the product.",
  },
];

function detectAllergens(text: string): string[] {
  const haystack = text.toLowerCase();
  return ALLERGEN_TERMS.filter((term) => term.pattern.test(haystack)).map(
    (term) => `${term.label} — detected in label text (confirm the declared allergen statement)`,
  );
}

function detectClaims(text: string): FoodAnalysis["claims"] {
  const claims: FoodAnalysis["claims"] = [];
  const seen = new Set<string>();
  for (const rule of CLAIM_RULES) {
    const match = text.match(rule.pattern);
    if (!match || seen.has(rule.label)) continue;
    seen.add(rule.label);
    claims.push({ text: match[0], topic: rule.topic, note: rule.note, needsReview: true });
  }
  return claims;
}

function splitIngredients(ingredientsText: string | null): string[] {
  if (!ingredientsText) return [];
  return ingredientsText
    .split(/[,;•]/)
    .map((part) => part.replace(/^[\s\-•*]+|[\s.]+$/g, "").trim())
    .filter((part) => part.length > 1)
    .slice(0, 40);
}

function extractSection(text: string, heading: RegExp, stop: RegExp): string | null {
  const match = heading.exec(text);
  if (!match) return null;
  const start = (match.index ?? 0) + match[0].length;
  const rest = text.slice(start);
  const stopMatch = stop.exec(rest);
  const segment = stopMatch ? rest.slice(0, stopMatch.index) : rest.slice(0, 260);
  return clean(segment.replace(/^[:\-\s]+/, "").slice(0, 400));
}

function inferFieldsFromText(rawText: string): Partial<ExtractedLabelFields> {
  const text = rawText.replace(/\r/g, "\n");
  const stop = /\b(allergen|nutrition|nutritional|net\s*(qty|quantity|weight)|fssai|batch|lot|best\s*before|use\s*by|expiry|exp\.?\s*date|mfg|manufactured|marketed|claims?)\b/i;
  const ingredientsText = extractSection(text, /\bingredients?\s*(list)?\s*[:\-]?/i, stop);
  const allergen = extractSection(text, /\b(allergen(s)?(\s+advice|\s+information)?|contains)\s*[:\-]?/i, stop);
  const dateMatch = text.match(/\b(best\s*before|use\s*by|expiry|exp\.?\s*date|expires?(?:\s+on)?)\b[^\n]{0,40}/i);
  const licenceMatch = text.match(/\b(?:fssai|lic(?:ence)?\.?\s*no\.?)[^\d]{0,14}(\d{14})\b/i);
  const batchMatch = text.match(/\b(?:batch|lot)(?:\s*(?:no\.?|code|number))?\s*[:\-]?\s*([A-Za-z0-9\-\/]{2,24})/i);
  const netQty = text.match(/\bnet\s*(?:qty|quantity|weight|content)\s*[:\-]?\s*([0-9][0-9.,]*\s*(?:g|gm|kg|ml|l|oz|pcs|pieces|tablets|capsules)?)/i);
  return {
    ingredientsText,
    allergensText: allergen,
    dateMark: dateMatch ? clean(dateMatch[0]) : null,
    fssaiLicence: licenceMatch ? licenceMatch[1] ?? null : null,
    batch: batchMatch ? batchMatch[1] ?? null : null,
    netQuantity: netQty ? clean(netQty[1]) : null,
  };
}

function interpretDateMark(raw: string | null): FoodAnalysis["dateMark"] {
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const caveat = "General reading only — check current FSSAI labelling rules and storage instructions on the pack.";
  if (/best\s*before/.test(lower)) {
    return {
      raw,
      interpretation:
        "'Best before' generally refers to quality: taste or texture may decline after that date, and it is not automatically the same as a safety-use-by date.",
      caveat,
    };
  }
  if (/use\s*by|expiry|expires|exp\.?\s*date/.test(lower)) {
    return {
      raw,
      interpretation:
        "'Use by' / expiry generally refers to the period up to which the food is expected to remain safe when stored as instructed.",
      caveat,
    };
  }
  return {
    raw,
    interpretation: "A date mark is present, but its type ('best before' vs 'use by') was not clearly read.",
    caveat,
  };
}

function checkLicence(raw: string | null): FoodAnalysis["licence"] {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  const formatValid = digits.length === 14 && /^[12]/.test(digits);
  return {
    raw,
    formatValid,
    note: formatValid
      ? "Format check only: 14 digits beginning with 1 or 2. This does not confirm that the licence is genuine or active on FOSCOS/FSSAI."
      : "The number does not match the usual 14-digit FSSAI licence format starting with 1 or 2. It may be misread or another kind of number — check the pack and FSSAI records.",
  };
}

/**
 * Deterministically interpret extracted label text. It never certifies safety,
 * and every claim is framed as needing source/rule review.
 */
export function parseFoodLabel(extraction: RawLabelExtraction, options: FoodParseOptions = {}): FoodAnalysis {
  const now = options.now ?? new Date();
  const threshold = options.ocrFieldThreshold ?? 0.8;
  const rawText = extraction.rawText.replace(/\u0000/g, " ").slice(0, 12000);
  const inferred = inferFieldsFromText(rawText);
  const fields: ExtractedLabelFields = {
    productName: clean(extraction.fields.productName) ?? null,
    brand: clean(extraction.fields.brand) ?? null,
    ingredientsText: clean(extraction.fields.ingredientsText) ?? inferred.ingredientsText ?? null,
    allergensText: clean(extraction.fields.allergensText) ?? inferred.allergensText ?? null,
    nutritionText: clean(extraction.fields.nutritionText) ?? null,
    netQuantity: clean(extraction.fields.netQuantity) ?? inferred.netQuantity ?? null,
    fssaiLicence: clean(extraction.fields.fssaiLicence) ?? inferred.fssaiLicence ?? null,
    batch: clean(extraction.fields.batch) ?? inferred.batch ?? null,
    dateMark: clean(extraction.fields.dateMark) ?? inferred.dateMark ?? null,
    claimsText: clean(extraction.fields.claimsText) ?? null,
  };

  const fieldConfidence: Record<string, number> = {
    productName: 0.8,
    brand: 0.8,
    ingredientsText: 0.8,
    allergensText: 0.8,
    nutritionText: 0.8,
    netQuantity: 0.8,
    fssaiLicence: 0.8,
    batch: 0.8,
    dateMark: 0.8,
    claimsText: 0.8,
    ...extraction.fieldConfidence,
  };

  const uncertainFields = new Set<string>(extraction.uncertainFields ?? []);
  for (const key of Object.keys(fields) as Array<keyof ExtractedLabelFields>) {
    const value = fields[key];
    if (value && (fieldConfidence[key] ?? 0.8) < threshold) uncertainFields.add(key);
  }

  const searchable = [
    rawText,
    fields.ingredientsText,
    fields.allergensText,
    fields.claimsText,
    fields.productName,
    fields.brand,
  ]
    .filter(Boolean)
    .join(" \n ");

  // 1. Additive codes — ambiguous OCR tokens become needs_confirmation, never a guess.
  const mentions = extractAdditiveMentions(searchable);
  const additiveChecks: AdditiveCheck[] = mentions.map((mention) => {
    const base = lookupAdditive(mention.raw, mention.confidence);
    if (mention.ambiguous) {
      return {
        ...base,
        status: "needs_confirmation",
        // Keep the suggested normalisation for the user to confirm, but do not rely on it.
        confidence: mention.confidence,
      };
    }
    return { ...base, confidence: mention.confidence };
  });

  // Free-form numbers are never treated as additive codes on their own: a net
  // quantity such as "500 g" or a year is not an additive declaration. Only
  // prefixed INS/E codes are interpreted.

  // Deduplicate by raw + normalised key.
  const uniqueChecks: AdditiveCheck[] = [];
  const seenCodes = new Set<string>();
  for (const check of additiveChecks) {
    const dedupe = `${check.codeRaw}|${check.codeNormalized ?? "x"}`;
    if (seenCodes.has(dedupe)) continue;
    seenCodes.add(dedupe);
    uniqueChecks.push(check);
  }

  // 2. Allergens and claims detected in visible text.
  const allergensDetected = detectAllergens(searchable);
  const claims = detectClaims(searchable);

  // 3. Missing fields (may simply be outside the photographed area).
  const fieldLabels: Record<keyof ExtractedLabelFields, string> = {
    productName: "Product name",
    brand: "Brand",
    ingredientsText: "Ingredient list",
    allergensText: "Allergen declaration",
    nutritionText: "Nutrition panel",
    netQuantity: "Net quantity",
    fssaiLicence: "FSSAI licence number",
    batch: "Batch / lot number",
    dateMark: "Date mark (best before / use by)",
    claimsText: "Marketing claims",
  };
  const missingFields: string[] = [];
  for (const key of Object.keys(fieldLabels) as Array<keyof ExtractedLabelFields>) {
    if (!fields[key]) missingFields.push(fieldLabels[key]);
  }

  // 4. Flags for the user — never a safety verdict.
  const flags: FoodAnalysis["flags"] = [
    {
      code: "label_reading_only",
      label: "Label reading only — not a laboratory test",
      detail:
        "This is an interpretation of visible label text. It cannot prove that a food is adulterated, contaminated, authentic, safe or unsafe to eat. A photograph alone never proves adulteration.",
      severity: "info",
    },
  ];
  if (needsConfirmation(uniqueChecks, uncertainFields, fields)) {
    flags.push({
      code: "confirmation_needed",
      label: "Some label text needs your confirmation",
      detail:
        "One or more additive codes or fields were read with low confidence. Confirm against the physical pack before relying on them.",
      severity: "attention",
    });
  }
  for (const check of uniqueChecks) {
    if (check.status === "unknown") {
      flags.push({
        code: `additive_unknown_${check.codeNormalized ?? "code"}`,
        label: `Additive ${check.codeNormalized ?? check.codeRaw} is not in the reference table`,
        detail:
          "Unknown here does not mean unsafe or prohibited. Check the current FSSAI rules or ask a food-safety professional.",
        severity: "attention",
      });
    }
  }
  if (allergensDetected.length > 0) {
    flags.push({
      code: "allergen_text_detected",
      label: "Allergen-related words detected",
      detail:
        "Allergen words were detected in the label text. Confirm the declared allergen statement on the pack. This is not medical or dietary advice.",
      severity: "attention",
    });
  }
  if (missingFields.length > 0) {
    flags.push({
      code: "label_fields_missing",
      label: "Some label fields were not visible or readable",
      detail: `${missingFields.join(", ")}. They may be outside the photo or unreadable; photograph the full label if needed.`,
      severity: "attention",
    });
  }
  if (claims.some((claim) => claim.needsReview)) {
    flags.push({
      code: "claim_review_needed",
      label: "Marketing/health claim needs source review",
      detail:
        "Claims on the label need review against current FSSAI claim rules and the full label context. A flagged claim is not automatically illegal or misleading.",
      severity: "attention",
    });
  }
  const licence = checkLicence(fields.fssaiLicence);
  if (licence && !licence.formatValid) {
    flags.push({
      code: "fssai_format_issue",
      label: "FSSAI licence number does not match the usual format",
      detail: licence.note,
      severity: "attention",
    });
  }
  const dateMark = interpretDateMark(fields.dateMark);
  if (!dateMark && fields.dateMark) {
    flags.push({
      code: "date_mark_unclear",
      label: "Date mark could not be interpreted",
      detail: "Confirm the exact wording on the pack.",
      severity: "attention",
    });
  }
  if (uniqueChecks.length === 0 && mentions.length === 0) {
    flags.push({
      code: "no_additive_codes_read",
      label: "No INS/E additive codes were read",
      detail:
        "The label may use additive names without codes, or the ingredient list may not have been readable. This does not mean the product has no additives.",
      severity: "info",
    });
  }
  for (const warning of extraction.warnings ?? []) {
    const text = warning.trim();
    if (text) flags.push({ code: "extraction_warning", label: "Extraction note", detail: text, severity: "info" });
  }

  return {
    provider: extraction.provider,
    rawText,
    productName: fields.productName,
    brand: fields.brand,
    ingredients: splitIngredients(fields.ingredientsText),
    allergensDetected,
    additiveChecks: uniqueChecks,
    claims,
    flags,
    missingFields,
    dateMark,
    licence,
    confirmationNeeded: needsConfirmation(uniqueChecks, uncertainFields, fields),
    labelEvidenceId: options.labelEvidenceId ?? extraction.labelEvidenceId ?? null,
    updatedAt: now.toISOString(),
  };
}

function needsConfirmation(
  checks: AdditiveCheck[],
  uncertainFields: Set<string>,
  fields: ExtractedLabelFields,
): boolean {
  const hasLowConfidenceField = Array.from(uncertainFields).some((field) => {
    const key = field as keyof ExtractedLabelFields;
    return Boolean(fields[key]);
  });
  return checks.some((check) => check.status === "needs_confirmation") || hasLowConfidenceField;
}

/** Merge a user-typed label answer into the OCR text before re-parsing. */
export function mergeConfirmationText(rawText: string, userConfirmedText: string): string {
  return `${rawText}\n\nUser-confirmed label text:\n${userConfirmedText}`;
}

export function emptyLabelFields(): ExtractedLabelFields {
  return { ...EMPTY_FIELDS };
}

export function additiveRecordsForLookup(raw: string): ReturnType<typeof findAdditiveByKey> {
  const key = normaliseAdditiveCode(raw);
  return key ? findAdditiveByKey(key) : undefined;
}
