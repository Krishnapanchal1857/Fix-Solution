import type {
  CaseState,
  Draft,
  DraftClaim,
  DraftVerification,
  DraftVerificationIssue,
} from "@/domain/schemas";
import { CATEGORY_BY_ID } from "@/domain/taxonomy";
import { isAuthorityHandoffEligible } from "@/knowledge";
import { newId, nowIso } from "@/domain/state";

/* ── Text helpers ────────────────────────────────────────────────────────── */

function normaliseSpace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function lower(text: string): string {
  return normaliseSpace(text).toLowerCase();
}

function tokenSet(text: string): Set<string> {
  const tokens = lower(text).match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return new Set(tokens.filter((t) => !STOPWORDS.has(t)));
}

const STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "have", "has", "had", "was", "were", "are",
  "not", "but", "you", "your", "our", "their", "they", "them", "his", "her", "she", "him", "its",
  "been", "being", "will", "would", "could", "should", "about", "into", "near", "there", "here",
  "what", "when", "where", "which", "who", "how", "why", "also", "than", "then", "some", "any",
  "can", "may", "might", "must", "all", "one", "two", "more", "very", "just", "only", "own",
  "please", "kindly", "request", "regarding", "under", "over", "after", "before", "between",
  "through", "during", "without", "within", "upon", "per", "via", "etc",
]);

function stripBullet(line: string): string {
  return line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim();
}

const SKIP_LINE_PATTERNS: RegExp[] = [
  /^(to|from|date|place|subject|dear|sir|madam|sincerely|regards|yours faithfully|yours sincerely|thank you|thanks)\b[\s,:]*.*$/i,
  /^[^.!?]{1,80}:$/,
  /^(draft|complaint|request|facts|details|sources?|references?|declaration|annexure)\b[^.!?]{0,50}$/i,
];

function isSkippableLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (SKIP_LINE_PATTERNS.some((pattern) => pattern.test(trimmed))) return true;
  return false;
}

/** Split body into claim units while leaving URLs and decimals intact. */
export function splitClaimUnits(body: string): string[] {
  const units: string[] = [];
  for (const rawLine of body.replace(/\r/g, "").split("\n")) {
    const line = stripBullet(rawLine);
    if (!line) continue;
    if (isSkippableLine(line)) continue;
    const sentences = line
      .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[])/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const sentence of sentences) {
      if (!isSkippableLine(sentence)) units.push(sentence);
    }
  }
  return units;
}

const OVERCLAIM_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: "safe to eat", pattern: /\bsafe\s+to\s+eat\b/i },
  { label: "unsafe to eat", pattern: /\bunsafe\s+to\s+eat\b/i },
  { label: "guaranteed outcome", pattern: /\bguarantee(?:d|s)?\s+(?:resolution|outcome|action|result|help)\b/i },
  { label: "definitive verdict", pattern: /\bdefinitely\s+(?:safe|unsafe|guilty|will\s+be\s+resolved)\b/i },
  { label: "FIR already filed", pattern: /\b(?:FIR|first\s+information\s+report)\s+(?:has\s+been|was|is)\s+(?:filed|registered|lodged)\b/i },
  { label: "complaint already submitted", pattern: /\bcomplaint\s+(?:has\s+been|was|is)\s+(?:filed|submitted)\b/i },
  { label: "promise of resolution", pattern: /\bwill\s+(?:definitely\s+)?be\s+resolved\b/i },
];

const SECTION_PATTERN = /\b(?:section|sec\.?|§)\s*(\d+[A-Za-z]*(?:\s*\([^)]{1,14}\))?)/gi;
const DEADLINE_PATTERNS = [
  /\b(?:within|in|by|before)\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|thirty|sixty|a|an)\s+(?:working\s+|calendar\s+|business\s+)?(?:days?|weeks?|months?|hours?|years?)\b/gi,
  /\b\d+\s*[- ]\s*(?:day|week|month|hour|year)s?\b/gi,
];
const PHONE_PATTERN = /(?:\+91[\s-]?)?\b\d(?:[\s-]?\d){9}\b|\b(?:112|181|1930|1064|1916|14416|1098|100|101)\b/g;
const URL_PATTERN = /https?:\/\/[^\s)\]"'<>]+/gi;

const SYSTEM_NOTE_PATTERNS: RegExp[] = [
  /^I request that\b/i,
  /^I am sharing\b/i,
  /^I am not asking\b/i,
  /^I understand that\b/i,
  /^I have not\b/i,
  /^I do not intend\b/i,
  /^I have kept\b/i,
  /^I would like\b/i,
  /^I can be contacted\b/i,
  /^Please\b/i,
  /^This draft\b/i,
  /^It has not been\b/i,
  /^Nothing in this draft\b/i,
  /^Note: This draft\b/i,
  /^This is an allegation\b/i,
  /^This is a suspected\b/i,
  /^This is preliminary\b/i,
  /^This is a factual account\b/i,
  /^Whether an additive\b/i,
  /^I am reporting\b/i,
  /^I am raising\b/i,
  /^I have preserved\b/i,
  /^This (?:source|legal source|channel)\b/i,
  /^The workspace\b/i,
  /^Official channel listed\b/i,
  /^Channels? (?:and sources )?listed\b/i,
  /^My safety is the priority\b/i,
  /^Issue category:/i,
  /^I am concerned that a claim\b/i,
  /^I am reporting a hygiene concern\b/i,
  /^My safety\b/i,
];

function getUrls(text: string): string[] {
  return (text.match(URL_PATTERN) ?? []).map((url) => url.replace(/[.,;:!?]+$/, ""));
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

function overlapFraction(unit: string, source: string): number {
  const a = tokenSet(unit);
  if (a.size === 0) return 0;
  const b = tokenSet(source);
  let hits = 0;
  for (const token of a) if (b.has(token)) hits += 1;
  return hits / a.size;
}

interface SourceContext {
  text: string;
  ref: string;
}

function buildSources(state: CaseState) {
  const allowedUrls = new Set<string>();
  const allowedNumbers = new Set<string>();
  const allowedPhones = new Set<string>();
  const contexts: SourceContext[] = [];
  const sectionOwners = new Map<string, string>();
  const userContexts: Array<{ text: string; ref: string; confirmed: boolean }> = [];

  const addText = (text: string, ref: string) => {
    for (const url of getUrls(text)) allowedUrls.add(url);
    for (const match of text.matchAll(PHONE_PATTERN)) {
      const digits = digitsOnly(match[0]);
      if (digits.length >= 10 || match[0].trim().length === 3) {
        // Store both the raw short code and the normalised digits form.
        allowedPhones.add(match[0].trim());
        allowedPhones.add(digits.slice(-10));
      }
    }
    contexts.push({ text, ref });
  };

  // User-supplied material: description, facts and clarifications.
  const userTexts: Array<{ text: string; ref: string; confirmed: boolean }> = [
    { text: state.description, ref: "description", confirmed: false },
    ...state.facts.map((fact) => ({
      text: fact.statement,
      ref: fact.id,
      confirmed: fact.provenance === "USER_CONFIRMED",
    })),
    ...state.clarifications.map((c) => ({ text: c.answer, ref: c.id, confirmed: true })),
  ];
  if (state.location) {
    userTexts.push({ text: state.location.label, ref: "location", confirmed: false });
  }
  for (const item of userTexts) {
    userContexts.push(item);
    addText(item.text, item.ref);
  }

  // Official/verified legal matches only (UNVERIFIED records never enter state.legalMatches).
  for (const match of state.legalMatches) {
    const text = [
      match.actTitle,
      match.section,
      match.sourceTitle,
      match.whyItMayApply,
      ...match.factsSupportingMatch,
      ...match.exceptionsOrCaveats,
      match.commencementStatus,
    ].join(" ");
    addText(text, match.recordId);
    addText(match.officialSourceUrl, match.recordId);
    for (const num of match.section.match(/\d+[A-Za-z]*(?:\s*\([^)]{1,14}\))?/g) ?? []) {
      sectionOwners.set(num.replace(/\s+/g, "").toLowerCase(), match.recordId);
    }
    contexts.push({ text: match.actTitle, ref: match.recordId });
    contexts.push({ text: match.section, ref: match.recordId });
  }

  // Authority registry matches, including UNVERIFIED candidates, are registry
  // data (not model output). Drafts should normally cite eligible channels, but
  // a phone number printed in a registry entry is still a known registry value.
  for (const authority of state.authorities) {
    const text = [
      authority.name,
      authority.channelName,
      authority.scope,
      authority.notes,
      authority.contactNote ?? "",
      authority.url,
    ].join(" ");
    addText(text, authority.authorityId);
  }
  if (state.officialChannel) addText(state.officialChannel.url, "official_channel");

  return { allowedUrls, allowedNumbers, allowedPhones, contexts, sectionOwners, userContexts };
}

/**
 * Verify a draft body against the case's facts and eligible registry records.
 * The verifier is intentionally conservative: section numbers, deadlines,
 * phone numbers, URLs and conclusory safety/legal claims that cannot be tied to
 * a supplied basis are blocking issues.
 */
export function verifyDraftBody(state: CaseState, body: string, checkedAt = nowIso()): {
  claims: DraftClaim[];
  verification: DraftVerification;
} {
  const sources = buildSources(state);
  const units = splitClaimUnits(body);
  const claims: DraftClaim[] = [];
  const issues: DraftVerificationIssue[] = [];
  let mappedClaimCount = 0;

  units.forEach((unit, index) => {
    const claimId = `cl_${index + 1}`;
    const unitIssues: DraftVerificationIssue[] = [];
    const sourceRefs: string[] = [];
    let official = false;
    let ocr = false;

    // 1. URLs must exist in the registry/legal bases.
    for (const url of getUrls(unit)) {
      if (sources.allowedUrls.has(url)) {
        official = true;
        const owner =
          state.legalMatches.find((m) => m.officialSourceUrl === url)?.recordId ??
          state.authorities.find((a) => a.url === url)?.authorityId ??
          (state.officialChannel?.url === url ? "official_channel" : undefined);
        if (owner && !sourceRefs.includes(owner)) sourceRefs.push(owner);
      } else {
        unitIssues.push({
          code: "unsupported_url",
          severity: "blocking",
          claim: unit,
          message: `URL not found in the case's verified registry sources: ${url}`,
        });
      }
    }

    // 2. Section citations must match a displayed/eligible legal match.
    for (const match of unit.matchAll(SECTION_PATTERN)) {
      const number = (match[1] ?? "").replace(/\s+/g, "").toLowerCase();
      const owner = sources.sectionOwners.get(number);
      if (!owner) {
        unitIssues.push({
          code: "unsupported_section_citation",
          severity: "blocking",
          claim: unit,
          message: `Section citation “${match[0]}” is not supported by an eligible legal record in this case.`,
        });
      } else {
        official = true;
        if (!sourceRefs.includes(owner)) sourceRefs.push(owner);
      }
    }

    // 3. Deadlines must appear in a user fact or eligible source.
    const allowedText = sources.contexts.map((c) => lower(c.text)).join(" || ");
    const seenDeadlines = new Set<string>();
    for (const pattern of DEADLINE_PATTERNS) {
      for (const match of unit.matchAll(pattern)) {
        const phrase = lower(match[0]);
        if (seenDeadlines.has(phrase)) continue;
        seenDeadlines.add(phrase);
        const owners = sources.contexts.filter((c) => lower(c.text).includes(phrase)).map((c) => c.ref);
        if (owners.length === 0 || !allowedText.includes(phrase)) {
          unitIssues.push({
            code: "unsupported_deadline",
            severity: "blocking",
            claim: unit,
            message: `Deadline-like phrase “${match[0]}” has no basis in the supplied facts or an eligible source.`,
          });
        } else {
          official = true;
          for (const owner of owners) if (!sourceRefs.includes(owner)) sourceRefs.push(owner);
        }
      }
    }

    // 4. Phone numbers must exist in supplied facts or registry entries.
    const seenPhones = new Set<string>();
    for (const match of unit.matchAll(PHONE_PATTERN)) {
      const raw = match[0].trim();
      const digits = digitsOnly(raw);
      const key = raw.length === 3 ? raw : digits.slice(-10);
      if (seenPhones.has(key)) continue;
      seenPhones.add(key);
      const allowed =
        raw.length === 3
          ? sources.allowedPhones.has(raw) || sources.allowedPhones.has(digits.slice(-10)) || sources.allowedPhones.has(digits)
          : sources.allowedPhones.has(key) || sources.allowedPhones.has(raw) || sources.allowedPhones.has(digits);
      if (!allowed) {
        unitIssues.push({
          code: "unsupported_phone",
          severity: "blocking",
          claim: unit,
          message: `Phone number “${raw}” has no basis in the supplied facts or an eligible registry entry.`,
        });
      } else {
        official = true;
        const owner = sources.contexts.find((c) => digitsOnly(c.text).includes(digits.slice(-10)))?.ref;
        if (owner && !sourceRefs.includes(owner)) sourceRefs.push(owner);
      }
    }

    // 5. Conclusory or outcome-promising language is blocked.
    for (const overclaim of OVERCLAIM_PATTERNS) {
      if (overclaim.pattern.test(unit)) {
        unitIssues.push({
          code: "blocked_claim",
          severity: "blocking",
          claim: unit,
          message: `The phrase “${overclaim.label}” cannot appear in a draft without agency-confirmed or professional evidence.`,
        });
      }
    }

    // 6. OCR-derived lines (food label fields) are labelled as such.
    if (
      state.food &&
      /^(product name|brand|additive codes?|claim on the label|allergen|label text)/i.test(unit)
    ) {
      ocr = true;
      if (!sourceRefs.includes("label")) sourceRefs.push("label");
    }

    // 7. Official-source lines: exact URLs, act titles or eligible authority names.
    if (!official) {
      for (const match of state.legalMatches) {
        if (unit.includes(match.actTitle) || unit.includes(match.sourceTitle)) {
          official = true;
          if (!sourceRefs.includes(match.recordId)) sourceRefs.push(match.recordId);
        }
      }
      for (const authority of state.authorities) {
        if (isAuthorityHandoffEligible(authority) && (unit.includes(authority.name) || unit.includes(authority.channelName))) {
          official = true;
          if (!sourceRefs.includes(authority.authorityId)) sourceRefs.push(authority.authorityId);
        }
      }
    }

    // Determine claim basis and provenance.
    let basis: DraftClaim["basis"];
    let provenance: DraftClaim["provenance"];
    let matchedUser: { ref: string; confirmed: boolean } | null = null;
    let bestOverlap = 0;
    for (const candidate of sources.userContexts) {
      const candidateText = normaliseSpace(candidate.text);
      let fraction = overlapFraction(unit, candidateText);
      if (candidateText.length >= 4 && lower(unit).includes(lower(candidateText))) {
        fraction = Math.max(fraction, 0.9);
      }
      if (fraction > bestOverlap) {
        bestOverlap = fraction;
        matchedUser = { ref: candidate.ref, confirmed: candidate.confirmed };
      }
    }

    if (unitIssues.length === 0 && official && !ocr && !(bestOverlap >= 0.72 && matchedUser)) {
      basis = "official_source";
      provenance = "OFFICIAL_SOURCE_VERIFIED";
      if (sourceRefs.length === 0) sourceRefs.push("registry");
    } else if (unitIssues.length === 0 && matchedUser && bestOverlap >= 0.6) {
      basis = "user_fact";
      provenance = matchedUser.confirmed ? "USER_CONFIRMED" : "USER_PROVIDED";
      if (!sourceRefs.includes(matchedUser.ref)) sourceRefs.push(matchedUser.ref);
    } else if (ocr) {
      basis = "ocr_extracted";
      provenance = "OCR_EXTRACTED";
    } else if (SYSTEM_NOTE_PATTERNS.some((pattern) => pattern.test(unit))) {
      basis = "system_note";
      provenance = "MODEL_INFERRED";
      if (sourceRefs.length === 0) sourceRefs.push("template");
    } else {
      basis = "user_assertion";
      provenance = "USER_PROVIDED";
      if (sourceRefs.length === 0) sourceRefs.push("draft_text");
    }

    if (unitIssues.length === 0) {
      if (basis === "system_note" && !sourceRefs.includes("template")) sourceRefs.push("template");
      if (basis === "user_assertion" && sourceRefs.length === 0) sourceRefs.push("draft_text");
      mappedClaimCount += 1;
    } else {
      issues.push(...unitIssues);
      // Keep at least one source ref so every stored claim is traceable to something.
      if (sourceRefs.length === 0) sourceRefs.push("unmapped");
    }

    claims.push({
      id: claimId,
      text: unit,
      basis,
      sourceRefs,
      provenance,
    });
  });

  if (units.length === 0) {
    issues.push({
      code: "empty_draft",
      severity: "blocking",
      message: "The draft has no verifiable sentences. Write at least one factual sentence.",
    });
  }

  const blocking = issues.some((issue) => issue.severity === "blocking");
  const verification: DraftVerification = {
    passed: !blocking && units.length > 0 && mappedClaimCount === units.length,
    checkedAt,
    issues,
    claimCount: units.length,
    mappedClaimCount,
  };
  return { claims, verification };
}

export function verifyExistingDraft(state: CaseState, draft: Draft, now = new Date()): Draft {
  const { claims, verification } = verifyDraftBody(state, draft.body, now.toISOString());
  return {
    ...draft,
    claims,
    verification,
    updatedAt: now.toISOString(),
  };
}

/* ── Deterministic draft composition ─────────────────────────────────────── */

const CATEGORY_PARAGRAPHS: Record<string, string[]> = {
  civic_road_infrastructure: [
    "I am reporting a road, footpath or street-infrastructure problem in the area mentioned here.",
    "I request that the responsible authority inspect the location and take appropriate action to make it safe.",
  ],
  civic_sanitation_water: [
    "I am reporting a sanitation, drainage, sewage or water-supply problem affecting the area mentioned here.",
    "I request that the responsible authority inspect the condition and restore the service or clean the affected area.",
  ],
  civic_streetlight_public_facility: [
    "I am reporting a problem with a streetlight or public facility described here.",
    "I request that the responsible authority inspect and repair or maintain the facility.",
  ],
  civic_public_service_delay: [
    "I am reporting a delay, refusal or lack of response in a government service described here.",
    "I request that the concerned office confirm the current status, explain the reason for the delay or refusal, and process my application in accordance with the applicable procedure.",
  ],
  civic_corruption: [
    "This is an allegation about a demand for money or misuse of position by a public servant. It has not been established and I am not asking for a finding of guilt.",
    "I have not confronted any person or created any evidence at personal risk, and I do not intend to do so.",
    "I request that the appropriate authority examine this allegation confidentially and guide me on the proper procedure.",
  ],
  civic_official_misconduct: [
    "I am reporting alleged misconduct, intimidation or obstruction by a public official as described here.",
    "I request that the appropriate authority examine the conduct and confirm the proper grievance route.",
  ],
  civic_police_rights: [
    "I am sharing a concern about police action, police inaction or the handling of my complaint.",
    "I request that the appropriate police authority examine my grievance and advise me on the proper procedure.",
  ],
  civic_housing: [
    "I am reporting a housing, society, landlord or homebuyer concern described here.",
    "I request that the appropriate authority or forum examine the matter and guide me on the proper procedure.",
  ],
  civic_environment_health: [
    "I am reporting a possible environmental or public-health hazard described here.",
    "I request that the appropriate authority inspect the location and take appropriate action within its powers.",
  ],
  civic_education_accessibility: [
    "I am reporting an education-facility, admission or accessibility concern described here.",
    "I request that the appropriate authority or institution examine the concern and take appropriate action.",
  ],
  civic_electoral_political: [
    "I am raising an election-process, public-information, elected-office service or policy concern described here.",
    "I am not asking for support or opposition to any political party or candidate.",
    "I request that the appropriate authority examine the matter and guide me on the proper procedure.",
  ],
  food_label_additive: [
    "I am asking for help understanding a packaged-food label described here.",
    "This draft does not state that the food is safe or unsafe to eat.",
  ],
  food_adulteration: [
    "This is a suspected adulteration, contamination or spoilage concern based on what I observed. It is not a laboratory finding.",
    "I request that the food-safety authority examine the concern and advise on testing or further procedure.",
  ],
  food_claim_marketing: [
    "I am concerned that a claim on a food product or advertisement may need review against current FSSAI rules.",
    "I am not asking the authority to treat the claim as automatically unlawful; a food-safety professional or the authority should assess it.",
  ],
  food_hygiene_premises: [
    "I am reporting a hygiene concern about a food premises or delivery described here; I have not entered any unsafe area.",
    "I request that the food-safety authority inspect the premises and take appropriate action.",
  ],
  safety_harassment_stalking: [
    "This is a factual account of harassment or stalking that I experienced, shared only for the purpose of seeking guidance or redress.",
    "I have not confronted the person and I do not intend to do so. My safety is the priority.",
    "I request that the authority examine this account confidentially and guide me on the proper procedure.",
  ],
  safety_workplace_harassment: [
    "This is a factual account of a workplace sexual harassment concern, shared only for the purpose of seeking guidance or redress.",
    "I have not named anyone publicly in this account. I request confidential guidance on the proper workplace or statutory forum.",
  ],
  safety_domestic_violence: [
    "This is a factual account of abuse at home, shared only for the purpose of seeking guidance or support.",
    "My safety is the priority. I request confidential guidance on the proper support and protection options.",
  ],
  safety_cyber_abuse: [
    "This is a factual account of online abuse or image-based abuse. I have preserved available links or screenshots and have not confronted the person.",
    "I request that the appropriate authority examine this account confidentially and guide me on the proper procedure.",
  ],
};

export interface ComposedDraft {
  title: string;
  body: string;
  language: CaseState["language"];
}

/** Deterministic, template-based composition from structured state. */
export function composeDraftBody(state: CaseState): ComposedDraft {
  const category = state.classification?.category ? CATEGORY_BY_ID[state.classification.category] : null;
  const label = category?.label ?? state.classification?.label ?? "Concern";
  const lines: string[] = [];

  lines.push("To,");
  lines.push("The concerned authority or grievance officer,");
  lines.push("I am sharing a factual account of the following problem for your examination.");
  lines.push(`Issue category: ${label}.`);
  if (state.language !== "en") {
    lines.push("Note: This draft was prepared in English; no machine translation has been applied.");
  }

  for (const paragraph of CATEGORY_PARAGRAPHS[category?.id ?? ""] ?? [
    "I am sharing the following concern for your examination.",
    "I request guidance on the proper procedure.",
  ]) {
    lines.push(paragraph);
  }

  lines.push(`What I reported: ${state.description.replace(/\s+/g, " ").trim()}`);
  for (const clarification of state.clarifications) {
    const answer = clarification.answer.replace(/\s+/g, " ").trim();
    if (answer) lines.push(`Further detail I provided: ${answer}`);
  }
  if (state.location) {
    lines.push(`Area as provided by me: ${state.location.label.replace(/\s+/g, " ").trim()}.`);
  }

  if (state.food) {
    const food = state.food;
    if (food.productName || food.brand) {
      const parts = [
        food.productName ? `product name: ${food.productName}` : null,
        food.brand ? `brand: ${food.brand}` : null,
      ].filter(Boolean);
      lines.push(`Product name read from the label — ${parts.join("; ")}.`);
    }
    if (food.additiveChecks.length > 0) {
      const codes = food.additiveChecks
        .map((check) => {
          const code = check.codeNormalized ?? check.codeRaw;
          if (check.status === "known" && check.name) return `${code} (${check.name})`;
          if (check.status === "needs_confirmation" || check.status === "ambiguous") {
            return `${check.codeRaw} (needs confirmation)`;
          }
          return `${code} (not in the reference table)`;
        })
        .join(", ");
      lines.push(`Additive codes read from the label: ${codes}.`);
      lines.push(
        "Whether an additive is permitted depends on the food category, conditions and maximum level in the current FSSAI rules; its presence here is not a finding that the food is unsafe or unlawful.",
      );
    }
    for (const claim of food.claims.slice(0, 4)) {
      lines.push(`Claim on the label that may need review: “${claim.text.replace(/\s+/g, " ").trim()}”.`);
    }
  }

  if (state.legalMatches.length > 0) {
    for (const match of state.legalMatches) {
      lines.push(
        `The workspace linked this possibly relevant legal source: ${match.actTitle} — ${match.section}. This is preliminary information, not legal advice or a human-reviewed opinion for my facts.`,
      );
    }
  }

  const eligibleAuthorities = state.authorities.filter(isAuthorityHandoffEligible);
  for (const authority of eligibleAuthorities.slice(0, 4)) {
    lines.push(
      `Official channel listed for reference: ${authority.name} — ${authority.channelName}. The workspace has not submitted anything for me.`,
    );
  }

  if (eligibleAuthorities.length > 0 || state.legalMatches.length > 0) {
    lines.push("Channels and sources listed in the workspace, for reference only:");
    const urls = new Set<string>();
    for (const authority of eligibleAuthorities.slice(0, 4)) urls.add(authority.url);
    for (const match of state.legalMatches) urls.add(match.officialSourceUrl);
    for (const url of urls) lines.push(url);
  }

  lines.push(
    "This draft was prepared from the details I supplied and the registry sources listed above. It has not been submitted to any authority.",
  );
  lines.push("I request that the authority examine this matter and guide me on the proper procedure.");
  lines.push("Yours faithfully,");
  lines.push(state.isDemo ? "[Demo applicant — fictional]" : "[Applicant name, if you wish to add it]");

  return {
    title: `Complaint draft — ${label}`,
    body: lines.join("\n"),
    language: state.language,
  };
}

/** Compose and verify a brand-new draft record (version 1 unless specified). */
export function createVerifiedDraft(
  state: CaseState,
  options: { now?: Date; version?: number; id?: string; editedByUser?: boolean } = {},
): Draft {
  const now = options.now ?? new Date();
  const composed = composeDraftBody(state);
  const { claims, verification } = verifyDraftBody(state, composed.body, now.toISOString());
  return {
    id: options.id ?? newId("draft"),
    version: options.version ?? 1,
    title: composed.title,
    body: composed.body,
    language: composed.language,
    claims,
    verification,
    editedByUser: options.editedByUser ?? false,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
}
