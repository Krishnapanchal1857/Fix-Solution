import legalJson from "./legal_sources.json";
import authoritiesJson from "./authorities.json";
import additivesJson from "./food_additives.json";
import taxonomyJson from "./taxonomy.json";
import { CATEGORY_BY_ID } from "@/domain/taxonomy";
import {
  SOURCE_STATUSES,
  type DomainId,
  type SourceStatus,
} from "@/domain/constants";
import type {
  AdditiveCheck,
  AuthorityMatch,
  LegalMatch,
  PendingApproval,
} from "@/domain/schemas";

/* ── Types ───────────────────────────────────────────────────────────────── */

export type JurisdictionScope = "mumbai" | "maharashtra" | "india";

export interface Jurisdiction {
  city: string;
  state: string;
  country: string;
  cityKey: string | null;
  stateKey: string | null;
  cityInPilot: boolean;
  stateInRegistry: boolean;
  status: "in_scope" | "out_of_scope" | "unknown";
  coverageNote: string;
  checkedAt: string;
}

export interface LegalSourceRecord {
  record_id: string;
  domain: DomainId;
  jurisdiction: string;
  jurisdiction_scope: JurisdictionScope;
  source_title: string;
  act_title: string;
  section_or_page: string;
  official_url: string;
  source_type: "ACT" | "RULE" | "GAZETTE" | "OFFICIAL_GUIDANCE" | "OFFICIAL_PORTAL";
  published_date: string | null;
  effective_from: string | null;
  effective_to: string | null;
  amendments_checked_at: string | null;
  last_accessed_at: string | null;
  last_verified_at: string | null;
  human_reviewer: string | null;
  reviewed_at: string | null;
  verification_status: SourceStatus;
  tags: string[];
  what_it_can_support: string;
  key_points: string[];
  known_limitations: string;
  next_review_at: string | null;
}

export type AuthorityFit = "primary" | "conditional" | "support";

export interface AuthorityRecord {
  authority_id: string;
  name: string;
  channel_name: string;
  url: string;
  jurisdiction_scope: { level: "city" | "state" | "india"; key: string };
  scope_label: string;
  category_fit: Record<string, AuthorityFit>;
  priority: number;
  verification_status: SourceStatus;
  last_checked_at: string | null;
  next_review_at: string | null;
  contact_note: string;
  notes: string;
}

export interface AdditiveRecord {
  key: string;
  code: string;
  e_number: string;
  aliases: string[];
  name: string;
  class: string;
  plain: string;
}

interface CoverageCity {
  city_key: string;
  city_name: string;
  state_key: string | null;
  state_name: string;
  aliases: string[];
}

interface CoverageData {
  pilot: CoverageCity & { country: string };
  state_aliases: string[];
  other_cities: CoverageCity[];
}

export const LEGAL_REGISTRY_VERSION: string = legalJson.version;
export const AUTHORITY_REGISTRY_VERSION: string = authoritiesJson.version;
export const ADDITIVE_REGISTRY_VERSION: string = additivesJson.version;
export const TAXONOMY_DISPLAY_VERSION: string = taxonomyJson.version;

const legalRecords = legalJson.records as unknown as LegalSourceRecord[];
const authorityRecords = authoritiesJson.authorities as unknown as AuthorityRecord[];
const additiveRecords = additivesJson.additives as unknown as AdditiveRecord[];
const coverage = authoritiesJson.coverage as unknown as CoverageData;

const ELIGIBLE_LEGAL_STATUSES: SourceStatus[] = ["SOURCE_OPENED", "HUMAN_REVIEWED", "CURRENT_STATUS_CHECKED"];
const ELIGIBLE_AUTHORITY_STATUSES: SourceStatus[] = ["SOURCE_OPENED", "HUMAN_REVIEWED", "CURRENT_STATUS_CHECKED"];

const LEGAL_STATUS_CONFIDENCE: Record<SourceStatus, number> = {
  UNVERIFIED: 0.2,
  SOURCE_OPENED: 0.6,
  CURRENT_STATUS_CHECKED: 0.75,
  HUMAN_REVIEWED: 0.85,
  SUPERSEDED: 0.1,
  STALE: 0.1,
  UNKNOWN: 0.05,
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsAlias(haystack: string, alias: string): boolean {
  const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(alias.toLowerCase())}($|[^a-z0-9])`, "i");
  return pattern.test(haystack);
}

function findCityMatch(label: string, cities: CoverageCity[]): CoverageCity | null {
  // Longest aliases first so "navi mumbai" wins over "mumbai".
  const sorted = [...cities].sort((a, b) => {
    const longestA = Math.max(...a.aliases.map((x) => x.length));
    const longestB = Math.max(...b.aliases.map((x) => x.length));
    return longestB - longestA;
  });
  for (const city of sorted) {
    if (city.aliases.some((alias) => containsAlias(label, alias))) return city;
  }
  return null;
}

/**
 * Resolve a free-text area to registry jurisdiction keys. This is an explicit,
 * versioned lookup — it never claims geocoding proves legal jurisdiction.
 */
export function resolveJurisdiction(locationLabel: string | null | undefined, now = new Date()): Jurisdiction {
  const checkedAt = now.toISOString();
  const label = (locationLabel ?? "").trim();
  if (!label) {
    return {
      city: "Unknown city",
      state: "Unknown state",
      country: "India",
      cityKey: null,
      stateKey: null,
      cityInPilot: false,
      stateInRegistry: false,
      status: "unknown",
      coverageNote:
        "No location was supplied. Only India-wide records can be considered; city and state specific records are unavailable.",
      checkedAt,
    };
  }

  const other = findCityMatch(label, coverage.other_cities);
  if (other) {
    return {
      city: other.city_name,
      state: other.state_name,
      country: "India",
      cityKey: other.city_key,
      stateKey: other.state_key,
      cityInPilot: false,
      stateInRegistry: other.state_key === "maharashtra",
      status: "out_of_scope",
      coverageNote: `${other.city_name} is recognised, but the automated municipal registry currently covers Mumbai only. State-wide and India-wide records may still apply.`,
      checkedAt,
    };
  }

  if (coverage.pilot.aliases.some((alias) => containsAlias(label, alias))) {
    return {
      city: coverage.pilot.city_name,
      state: coverage.pilot.state_name,
      country: coverage.pilot.country,
      cityKey: coverage.pilot.city_key,
      stateKey: coverage.pilot.state_key,
      cityInPilot: true,
      stateInRegistry: true,
      status: "in_scope",
      coverageNote:
        "Location text matches the Mumbai pilot registry. This is a text match, not proof of the legal jurisdiction for a particular road, building or service.",
      checkedAt,
    };
  }

  if (coverage.state_aliases.some((alias) => containsAlias(label, alias))) {
    return {
      city: "Unknown city",
      state: "Maharashtra",
      country: "India",
      cityKey: null,
      stateKey: "maharashtra",
      cityInPilot: false,
      stateInRegistry: true,
      status: "out_of_scope",
      coverageNote:
        "Maharashtra is recognised, but no city was matched. Maharashtra-level and India-wide records may apply; city-specific municipal records are unavailable.",
      checkedAt,
    };
  }

  return {
    city: "Unrecognised area",
    state: "Unrecognised state",
    country: "India",
    cityKey: null,
    stateKey: null,
    cityInPilot: false,
    stateInRegistry: false,
    status: "unknown",
    coverageNote:
      "The location was not recognised in the versioned registry. Only India-wide records may be available. Do not assume a municipal authority or state law applies.",
    checkedAt,
  };
}

/* ── Legal retrieval and verification ───────────────────────────────────── */

export function getLegalRecords(): readonly LegalSourceRecord[] {
  return legalRecords;
}

export function isScopeSatisfied(scope: JurisdictionScope, jurisdiction: Jurisdiction | null): boolean {
  if (scope === "india") return true;
  if (!jurisdiction) return false;
  if (scope === "maharashtra") return jurisdiction.stateKey === "maharashtra";
  return jurisdiction.cityKey === "mumbai";
}

export function effectiveLegalStatus(record: LegalSourceRecord, now = new Date()): SourceStatus {
  if (!(SOURCE_STATUSES as readonly string[]).includes(record.verification_status)) return "UNKNOWN";
  if (
    record.verification_status !== "UNVERIFIED" &&
    record.next_review_at &&
    new Date(record.next_review_at).getTime() < now.getTime()
  ) {
    return "STALE";
  }
  return record.verification_status;
}

export interface LegalCandidate {
  record: LegalSourceRecord;
  score: number;
  effectiveStatus: SourceStatus;
}

export function retrieveLegalCandidates(params: {
  categoryId: string;
  jurisdiction: Jurisdiction | null;
  now?: Date;
  minScore?: number;
}): LegalCandidate[] {
  const now = params.now ?? new Date();
  const minScore = params.minScore ?? 0.5;
  const category = CATEGORY_BY_ID[params.categoryId];
  if (!category) return [];
  const tags = new Set(category.candidateKnowledgeTags);

  const candidates: LegalCandidate[] = [];
  for (const record of legalRecords) {
    if (!isScopeSatisfied(record.jurisdiction_scope, params.jurisdiction)) continue;
    const overlap = record.tags.filter((tag) => tags.has(tag)).length;
    if (overlap === 0) continue;
    const score = overlap / Math.max(1, tags.size);
    if (score < minScore) continue;
    candidates.push({ record, score, effectiveStatus: effectiveLegalStatus(record, now) });
  }
  return candidates.sort((a, b) => b.score - a.score || a.record.record_id.localeCompare(b.record.record_id));
}

export function isLegalDisplayEligible(record: LegalSourceRecord, now = new Date()): boolean {
  const status = effectiveLegalStatus(record, now);
  return ELIGIBLE_LEGAL_STATUSES.includes(status);
}

export interface RejectedLegalCandidate {
  record: LegalSourceRecord;
  reason: string;
}

export function verifyLegalCandidate(params: {
  record: LegalSourceRecord;
  categoryId: string;
  jurisdiction: Jurisdiction | null;
  now?: Date;
  supportingFacts?: string[];
  missingFacts?: string[];
}): { match: LegalMatch | null; rejected?: RejectedLegalCandidate } {
  const { record, categoryId, jurisdiction } = params;
  const now = params.now ?? new Date();
  const status = effectiveLegalStatus(record, now);
  const reject = (reason: string) => ({ match: null, rejected: { record, reason } });

  if (!isScopeSatisfied(record.jurisdiction_scope, jurisdiction)) {
    return reject("Record jurisdiction does not match the case jurisdiction.");
  }
  if (status === "UNVERIFIED") {
    return reject("Record is UNVERIFIED — candidates may not be shown as applicable law.");
  }
  if (status === "SUPERSEDED") return reject("Record is marked SUPERSEDED.");
  if (status === "STALE") return reject("Record review date has passed — treated as STALE.");
  if (status === "UNKNOWN") return reject("Record status is UNKNOWN.");
  if (!ELIGIBLE_LEGAL_STATUSES.includes(status)) return reject("Record status is not eligible for display.");
  if (!record.last_verified_at) return reject("Record has no source verification date.");
  if (status === "HUMAN_REVIEWED" && (!record.human_reviewer || !record.reviewed_at)) {
    return reject("HUMAN_REVIEWED requires a named reviewer and review date.");
  }
  if (!(SOURCE_STATUSES as readonly string[]).includes(status)) return reject("Unknown record status.");

  const category = CATEGORY_BY_ID[categoryId];
  if (!category) return reject("Unknown issue category.");

  const knownLimits = record.known_limitations?.trim();
  const caveats = [
    ...(knownLimits ? [knownLimits] : []),
    ...(status === "SOURCE_OPENED"
      ? ["Official source was accessed, but a qualified legal reviewer has not checked this provision for your facts."]
      : []),
  ];

  const supporting =
    params.supportingFacts && params.supportingFacts.length > 0
      ? params.supportingFacts
      : [record.what_it_can_support];

  const match: LegalMatch = {
    id: `lm_${record.record_id}`,
    recordId: record.record_id,
    actTitle: record.act_title,
    section: record.section_or_page,
    jurisdiction: record.jurisdiction,
    sourceTitle: record.source_title,
    candidateAct: record.act_title,
    candidateSection: record.section_or_page,
    whyItMayApply: `${record.what_it_can_support} This is potentially relevant to the reported category “${category.label}” only on the facts you supplied.`,
    factsSupportingMatch: supporting,
    missingFacts: params.missingFacts ?? [],
    exceptionsOrCaveats: caveats,
    officialSourceUrl: record.official_url,
    sourceVersion: `${LEGAL_REGISTRY_VERSION} · accessed ${record.last_accessed_at?.slice(0, 10) ?? "unknown"}`,
    commencementStatus: record.effective_from
      ? `Effective from ${record.effective_from}; commencement/amendment status not independently reviewed.`
      : "Commencement status not verified for this registry version.",
    lastVerifiedAt: record.last_verified_at,
    nextReviewAt: record.next_review_at ?? new Date(now.getTime() + 30 * 86400000).toISOString(),
    reviewStatus: status,
    confidence: LEGAL_STATUS_CONFIDENCE[status],
    humanReviewRequired: status !== "HUMAN_REVIEWED" || !record.human_reviewer,
    reviewNotes: record.human_reviewer ? `Reviewed by ${record.human_reviewer}` : undefined,
    retrievedAt: now.toISOString(),
  };
  return { match };
}

/* ── Authorities ─────────────────────────────────────────────────────────── */

function effectiveAuthorityStatus(record: AuthorityRecord, now: Date): SourceStatus {
  if (record.next_review_at && new Date(record.next_review_at).getTime() < now.getTime()) return "STALE";
  return record.verification_status;
}

export function isAuthorityHandoffEligible(match: AuthorityMatch): boolean {
  return (
    ELIGIBLE_AUTHORITY_STATUSES.includes(match.verificationStatus) &&
    match.lastCheckedAt !== null
  );
}

export function lookupAuthorities(params: {
  categoryId: string;
  jurisdiction: Jurisdiction | null;
  now?: Date;
}): AuthorityMatch[] {
  const now = params.now ?? new Date();
  const matches: AuthorityMatch[] = [];
  for (const record of authorityRecords) {
    const fit = record.category_fit[params.categoryId];
    if (!fit) continue;
    if (record.jurisdiction_scope.level === "city" && params.jurisdiction?.cityKey !== record.jurisdiction_scope.key) continue;
    if (record.jurisdiction_scope.level === "state" && params.jurisdiction?.stateKey !== record.jurisdiction_scope.key) continue;
    const status = effectiveAuthorityStatus(record, now);
    matches.push({
      id: `au_${record.authority_id}`,
      authorityId: record.authority_id,
      name: record.name,
      channelName: record.channel_name,
      url: record.url,
      scope: record.scope_label,
      fit,
      verificationStatus: status,
      lastCheckedAt: record.last_checked_at,
      nextReviewAt: record.next_review_at,
      notes: record.notes,
      contactNote: record.contact_note || undefined,
    });
  }
  const fitRank: Record<AuthorityFit, number> = { primary: 0, conditional: 1, support: 2 };
  const priority = new Map(authorityRecords.map((r) => [r.authority_id, r.priority]));
  return matches.sort((a, b) => {
    return (
      fitRank[a.fit] - fitRank[b.fit] ||
      (priority.get(a.authorityId) ?? 999) - (priority.get(b.authorityId) ?? 999)
    );
  });
}

export function pickHandoffAuthority(authorities: AuthorityMatch[]): AuthorityMatch | null {
  const eligible = authorities.filter(isAuthorityHandoffEligible);
  return (
    eligible.find((a) => a.fit === "primary") ??
    eligible.find((a) => a.fit === "conditional") ??
    eligible.find((a) => a.fit === "support") ??
    null
  );
}

export function approvalFingerprint(approval: Pick<PendingApproval, "action" | "channelUrl" | "draftId" | "draftVersion">): string {
  return `${approval.action}|${approval.channelUrl}|${approval.draftId}|${approval.draftVersion}`;
}

/* ── Additives ───────────────────────────────────────────────────────────── */

const additiveByKey = new Map(additiveRecords.map((a) => [a.key, a]));

export function getAdditiveRecords(): readonly AdditiveRecord[] {
  return additiveRecords;
}

/** Normalise tokens such as "INS 621", "E-621", "e 621", "INS621" to a lookup key. */
export function normaliseAdditiveCode(raw: string): string | null {
  const cleaned = raw.replace(/[\s\-–—]/g, "").toUpperCase();
  const match = cleaned.match(/^(INS|E)?(\d{2,4})(\([IVX]+\)|[A-Z]{1,2})?$/);
  if (!match) return null;
  const num = match[2];
  // Parentheses are display syntax, not part of the lookup key: INS 500(ii) and
  // INS500II must resolve to the same registry entry.
  const suffix = (match[3] ?? "").replace(/[()]/g, "").toUpperCase();
  if (!num) return null;
  return `INS${num}${suffix}`;
}

export function parseAdditiveTokens(text: string): Array<{ raw: string; key: string | null; ambiguous: boolean }> {
  const results: Array<{ raw: string; key: string | null; ambiguous: boolean }> = [];
  const seen = new Set<string>();
  // Matches INS/E codes with optional spaces/hyphens and optional sub-code. Deliberately
  // rejects garbled digits like "6?1" so callers can ask for confirmation instead of guessing.
  const regex = /\b(?:INS|E)\s?[-–—]?\s?(\d{2,4})(\s?\([ivxIVX]+\)|[a-zA-Z])?\b/g;
  for (const match of text.matchAll(regex)) {
    const raw = match[0].trim();
    const key = normaliseAdditiveCode(raw);
    const dedupeKey = `${raw}|${key ?? "null"}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    results.push({ raw, key, ambiguous: key === null });
  }
  // Standalone 3-digit E-number style codes only when listed after "additive" wording
  // are not inferred automatically; callers can parse typed labels via parseAdditiveMentions.
  return results;
}

export function findAdditiveByKey(key: string): AdditiveRecord | undefined {
  return additiveByKey.get(key);
}

export function lookupAdditive(raw: string, confidence?: number | null): AdditiveCheck {
  const key = normaliseAdditiveCode(raw);
  const base = {
    codeRaw: raw,
    codeNormalized: key,
    sourceId: additivesJson.source_record_id,
    confidence: confidence ?? null,
  };
  if (!key) {
    return {
      ...base,
      name: null,
      className: null,
      plainLanguage: null,
      regulatoryNote: null,
      status: "ambiguous",
    };
  }
  const record = additiveByKey.get(key);
  if (!record) {
    return {
      ...base,
      codeNormalized: key,
      name: null,
      className: null,
      plainLanguage: null,
      regulatoryNote: `No entry for ${key} in this additive reference table. That does not mean the additive is unsafe or prohibited — it may be permitted under a condition, listed under another code, or simply not yet in this registry. Check the current FSSAI rules or ask a food-safety professional.`,
      status: "unknown",
    };
  }
  return {
    ...base,
    codeNormalized: key,
    name: record.name,
    className: record.class,
    plainLanguage: record.plain,
    regulatoryNote: additivesJson.general_note,
    status: "known",
  };
}

export function additiveAliases(): string[] {
  return additiveRecords.flatMap((a) => [a.code, a.e_number]);
}
