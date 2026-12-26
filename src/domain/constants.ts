export const CASE_STATUSES = [
  "DRAFT",
  "INVESTIGATING",
  "NEEDS_INFORMATION",
  "AWAITING_USER_APPROVAL",
  "APPROVED",
  "ANALYSIS_COMPLETE",
  "USER_REPORTED_SUBMITTED",
  "FOLLOW_UP_DUE",
  "USER_REPORTED_RESOLVED",
  "REFERRED_TO_EMERGENCY",
  "CLOSED_BY_USER",
  "PAUSED",
] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

export const STATUS_LABEL: Record<CaseStatus, string> = {
  DRAFT: "Draft",
  INVESTIGATING: "Investigating",
  NEEDS_INFORMATION: "Needs your input",
  AWAITING_USER_APPROVAL: "Awaiting approval",
  APPROVED: "Approved — ready for handoff",
  ANALYSIS_COMPLETE: "Analysis complete",
  USER_REPORTED_SUBMITTED: "User-reported submitted",
  FOLLOW_UP_DUE: "Follow-up due",
  USER_REPORTED_RESOLVED: "User-reported resolved",
  REFERRED_TO_EMERGENCY: "Emergency guidance shown",
  CLOSED_BY_USER: "Closed by user",
  PAUSED: "Paused — can resume",
};

export const DOMAINS = ["civic", "food", "safety"] as const;
export type DomainId = (typeof DOMAINS)[number];

export const DOMAIN_META: Record<DomainId, { name: string; short: string; accent: string }> = {
  civic: { name: "CivicFix", short: "Civic", accent: "var(--domain-civic)" },
  food: { name: "FoodSafe", short: "Food", accent: "var(--domain-food)" },
  safety: { name: "Safety", short: "Safety", accent: "var(--domain-safety)" },
};

export const LANGUAGES = ["en", "hi", "mr"] as const;
export type LanguageCode = (typeof LANGUAGES)[number];
export const LANGUAGE_LABEL: Record<LanguageCode, string> = {
  en: "English",
  hi: "हिन्दी (Hindi)",
  mr: "मराठी (Marathi)",
};

export const PROVENANCE = [
  "USER_PROVIDED",
  "MODEL_INFERRED",
  "OCR_EXTRACTED",
  "OFFICIAL_SOURCE_VERIFIED",
  "HUMAN_REVIEWED",
  "USER_CONFIRMED",
  "AGENCY_CONFIRMED",
] as const;
export type Provenance = (typeof PROVENANCE)[number];

export const PROVENANCE_LABEL: Record<Provenance, string> = {
  USER_PROVIDED: "User-provided",
  MODEL_INFERRED: "AI-analyzed",
  OCR_EXTRACTED: "OCR-extracted",
  OFFICIAL_SOURCE_VERIFIED: "Official source checked",
  HUMAN_REVIEWED: "Human-reviewed",
  USER_CONFIRMED: "User-confirmed",
  AGENCY_CONFIRMED: "Agency-confirmed",
};

export const SOURCE_STATUSES = [
  "UNVERIFIED",
  "SOURCE_OPENED",
  "HUMAN_REVIEWED",
  "CURRENT_STATUS_CHECKED",
  "SUPERSEDED",
  "STALE",
  "UNKNOWN",
] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

export const SOURCE_STATUS_LABEL: Record<SourceStatus, string> = {
  UNVERIFIED: "Unverified — discovered only",
  SOURCE_OPENED: "Official source linked — not human-reviewed",
  HUMAN_REVIEWED: "Human-reviewed",
  CURRENT_STATUS_CHECKED: "Current status checked",
  SUPERSEDED: "Superseded",
  STALE: "Review overdue — treat as stale",
  UNKNOWN: "Unknown — no reliable match",
};

export const EMERGENCY_NUMBERS = {
  emergency: "112",
  womenHelpline: "181",
  cybercrime: "1930",
} as const;

export const APP_NAME = "FixSolution";
export const NOTICE_VERSION = "notice-2026.12-draft";
export const ACKNOWLEDGEMENT_VERSION = "ack-2026.12-v1";
export const DEMO_DISCLAIMER =
  "Demonstration only — fictional data, simulated actions and no real government submission.";

export const CONSENT_PURPOSES = [
  "ai_processing",
  "evidence_storage",
  "location_access",
  "trusted_contact_sharing",
  "research_model_improvement",
] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export const DEFAULT_THRESHOLDS = {
  classifierConfidence: 0.55,
  ocrFieldConfidence: 0.8,
  legalRetrievalMinScore: 0.5,
} as const;
