import { z } from "zod";
import {
  CASE_STATUSES,
  DOMAINS,
  LANGUAGES,
  PROVENANCE,
  SOURCE_STATUSES,
} from "./constants";

const isoString = z.string().datetime({ offset: true });
const provenanceSchema = z.enum(PROVENANCE);
const sourceStatusSchema = z.enum(SOURCE_STATUSES);
const caseStatusSchema = z.enum(CASE_STATUSES);
const domainIdSchema = z.enum(DOMAINS);
const languageSchema = z.enum(LANGUAGES);

/* ── Inputs ──────────────────────────────────────────────────────────────── */

export const createCaseInputSchema = z.object({
  description: z.string().trim().min(8, "Describe the problem in at least a few words.").max(4000),
  language: languageSchema.default("en"),
  title: z.string().trim().max(120).optional(),
  locationLabel: z.string().trim().max(240).optional(),
  coordinates: z
    .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
    .optional(),
  consents: z.object({
    aiProcessing: z.boolean(),
    evidenceStorage: z.boolean().default(false),
    locationAccess: z.boolean().default(false),
    researchModelImprovement: z.boolean().default(false),
  }),
});
export type CreateCaseInput = z.infer<typeof createCaseInputSchema>;

export const respondInputSchema = z.object({
  answer: z.string().trim().min(1).max(1200),
});

export const approvalInputSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(1000).optional(),
});

export const editDraftInputSchema = z.object({
  body: z.string().trim().min(20).max(12000),
});

export const statusActionInputSchema = z.object({
  action: z.enum([
    "user_reported_submitted",
    "user_reported_resolved",
    "reopen",
    "close",
    "schedule_follow_up",
    "complete_follow_up",
  ]),
  referenceNumber: z.string().trim().max(80).optional(),
  officialChannel: z.string().trim().max(200).optional(),
  followUpAt: isoString.optional(),
  note: z.string().trim().max(500).optional(),
});
export type StatusActionInput = z.infer<typeof statusActionInputSchema>;

export const phoneStartSchema = z.object({
  phone: z
    .string()
    .trim()
    .regex(/^\+?[1-9]\d{9,14}$/, "Enter a mobile number with country code, e.g. +919876543210."),
});

export const phoneVerifySchema = phoneStartSchema.extend({
  code: z.string().trim().regex(/^\d{4,8}$/, "Enter the numeric code."),
});

export const reviewActionSchema = z.object({
  correctedLabel: z.string().trim().min(1).max(80),
  note: z.string().trim().max(1000).optional(),
  decision: z.enum(["correct", "confirm", "reject"]),
});

export const updateDisplayNameSchema = z.object({
  displayName: z.string().trim().max(60).nullable(),
});

/* ── 2.0 profile, privacy and account inputs ─────────────────────────────── */

export const CONSENT_PURPOSES = [
  "location_sharing",
  "data_sharing",
  "research_model_improvement",
  "email_updates",
] as const;

export const profilePatchSchema = z
  .object({
    theme: z.enum(["dark", "light"]).optional(),
    language: languageSchema.optional(),
    shareLocation: z.boolean().optional(),
    dataSharing: z.boolean().optional(),
    researchModelImprovement: z.boolean().optional(),
    evidenceRetentionDays: z.number().int().min(1).max(3650).optional(),
    notifications: z
      .object({
        emailUpdates: z.boolean().optional(),
        followUpReminders: z.boolean().optional(),
        productUpdates: z.boolean().optional(),
      })
      .optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Provide at least one setting to update." });
export type ProfilePatchInput = z.infer<typeof profilePatchSchema>;

export const avatarInputSchema = z.object({
  /** A re-encoded avatar data URL (<= 200 KB) or null to remove the photo. */
  image: z.string().max(400_000).nullable(),
});
export type AvatarInput = z.infer<typeof avatarInputSchema>;

export const accountDeleteSchema = z.object({
  confirm: z.literal("DELETE"),
  password: z.string().min(1).max(128).optional(),
});
export type AccountDeleteInput = z.infer<typeof accountDeleteSchema>;

/* ── Case state parts ────────────────────────────────────────────────────── */

export const classificationSchema = z.object({
  category: z.string().nullable(),
  domain: domainIdSchema.nullable(),
  label: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  alternatives: z.array(
    z.object({ category: z.string(), label: z.string(), confidence: z.number().min(0).max(1) }),
  ),
  provisional: z.boolean(),
  method: z.enum(["baseline_model", "rules", "fixture", "gemini"]),
  modelVersion: z.string().optional(),
  rationale: z.string().optional(),
});
export type Classification = z.infer<typeof classificationSchema>;

export const urgencySchema = z.object({
  level: z.enum(["emergency", "urgent", "routine"]),
  label: z.string(),
  reasons: z.array(z.string()),
  checkedBy: z.enum(["preflight", "tool", "fixture"]),
  requiresEmergencyExit: z.boolean(),
});
export type Urgency = z.infer<typeof urgencySchema>;

export const coordinatesSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const jurisdictionSchema = z.object({
  city: z.string(),
  state: z.string(),
  country: z.string(),
  cityKey: z.string().nullable().default(null),
  stateKey: z.string().nullable().default(null),
  cityInPilot: z.boolean().default(false),
  stateInRegistry: z.boolean().default(false),
  status: z.enum(["in_scope", "out_of_scope", "unknown"]),
  coverageNote: z.string(),
  checkedAt: isoString,
});

export const caseLocationSchema = z.object({
  label: z.string().max(240),
  coordinates: coordinatesSchema.optional(),
  precision: z.enum(["exact", "approximate", "area", "unknown"]),
  source: z.enum(["user", "fixture", "geocoded"]),
  consent: z.boolean(),
  jurisdiction: jurisdictionSchema.optional(),
});
export type CaseLocation = z.infer<typeof caseLocationSchema>;

export const caseFactSchema = z.object({
  id: z.string(),
  statement: z.string(),
  provenance: provenanceSchema,
  userConfirmed: z.boolean(),
  sourceRef: z.string().optional(),
  createdAt: isoString,
});
export type CaseFact = z.infer<typeof caseFactSchema>;

export const photoAnalysisSchema = z.object({
  kind: z.literal("photo"),
  provider: z.enum(["gemini", "fixture"]),
  status: z.enum(["analyzed", "needs_confirmation", "unavailable"]),
  summary: z.string(),
  observableFeatures: z.array(z.string()),
  possibleCategory: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  safetyObservations: z.array(z.string()),
  caveats: z.array(z.string()),
  analyzedAt: isoString,
});

export const labelAnalysisSchema = z.object({
  kind: z.literal("label"),
  provider: z.enum(["gemini", "fixture", "typed_text"]),
  status: z.enum(["analyzed", "needs_confirmation", "unavailable"]),
  rawText: z.string(),
  fields: z.object({
    productName: z.string().nullable(),
    brand: z.string().nullable(),
    ingredientsText: z.string().nullable(),
    allergensText: z.string().nullable(),
    nutritionText: z.string().nullable(),
    netQuantity: z.string().nullable(),
    fssaiLicence: z.string().nullable(),
    batch: z.string().nullable(),
    dateMark: z.string().nullable(),
    claimsText: z.string().nullable(),
  }),
  fieldConfidence: z.record(z.string(), z.number().min(0).max(1)),
  uncertainFields: z.array(z.string()),
  warnings: z.array(z.string()),
  analyzedAt: isoString,
});

export const evidenceAnalysisSchema = z.discriminatedUnion("kind", [
  photoAnalysisSchema,
  labelAnalysisSchema,
]);

export const evidenceSchema = z.object({
  id: z.string(),
  kind: z.enum(["image", "pdf"]),
  role: z.enum(["photo", "label", "document"]),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string(),
  consent: z.boolean(),
  retentionExpiresAt: isoString.optional(),
  createdAt: isoString,
  status: z.enum(["uploaded", "analyzed", "needs_confirmation", "unavailable"]),
  analysis: evidenceAnalysisSchema.optional(),
  previewDataUrl: z.string().optional(), // fixture-only, never stored for real uploads
});
export type EvidenceItem = z.infer<typeof evidenceSchema>;

export const additiveCheckSchema = z.object({
  codeRaw: z.string(),
  codeNormalized: z.string().nullable(),
  name: z.string().nullable(),
  className: z.string().nullable(),
  plainLanguage: z.string().nullable(),
  regulatoryNote: z.string().nullable(),
  status: z.enum(["known", "unknown", "ambiguous", "needs_confirmation"]),
  confidence: z.number().min(0).max(1).nullable(),
  sourceId: z.string().nullable(),
});
export type AdditiveCheck = z.infer<typeof additiveCheckSchema>;

export const foodClaimSchema = z.object({
  text: z.string(),
  topic: z.string(),
  note: z.string(),
  needsReview: z.boolean(),
});

export const foodFlagSchema = z.object({
  code: z.string(),
  label: z.string(),
  detail: z.string(),
  severity: z.enum(["info", "attention"]),
});

export const foodAnalysisSchema = z.object({
  provider: z.enum(["gemini", "fixture", "typed_text"]),
  rawText: z.string(),
  productName: z.string().nullable(),
  brand: z.string().nullable(),
  ingredients: z.array(z.string()),
  allergensDetected: z.array(z.string()),
  additiveChecks: z.array(additiveCheckSchema),
  claims: z.array(foodClaimSchema),
  flags: z.array(foodFlagSchema),
  missingFields: z.array(z.string()),
  dateMark: z
    .object({ raw: z.string(), interpretation: z.string(), caveat: z.string() })
    .nullable(),
  licence: z.object({ raw: z.string(), formatValid: z.boolean(), note: z.string() }).nullable(),
  confirmationNeeded: z.boolean(),
  labelEvidenceId: z.string().nullable(),
  updatedAt: isoString,
});
export type FoodAnalysis = z.infer<typeof foodAnalysisSchema>;

export const findingSchema = z.object({
  id: z.string(),
  kind: z.enum(["analysis", "evidence", "legal", "authority", "food", "safety"]),
  title: z.string(),
  detail: z.string(),
  provenance: provenanceSchema,
  sourceRefs: z.array(z.string()),
  confidence: z.number().min(0).max(1).optional(),
  needsReview: z.boolean(),
  createdAt: isoString,
});
export type Finding = z.infer<typeof findingSchema>;

export const legalMatchSchema = z.object({
  id: z.string(),
  recordId: z.string(),
  actTitle: z.string(),
  section: z.string(),
  jurisdiction: z.string(),
  sourceTitle: z.string(),
  candidateAct: z.string(),
  candidateSection: z.string(),
  whyItMayApply: z.string(),
  factsSupportingMatch: z.array(z.string()),
  missingFacts: z.array(z.string()),
  exceptionsOrCaveats: z.array(z.string()),
  officialSourceUrl: z.string().url(),
  sourceVersion: z.string(),
  commencementStatus: z.string(),
  lastVerifiedAt: isoString,
  nextReviewAt: isoString,
  reviewStatus: sourceStatusSchema,
  confidence: z.number().min(0).max(1),
  humanReviewRequired: z.boolean(),
  reviewNotes: z.string().optional(),
  retrievedAt: isoString,
});
export type LegalMatch = z.infer<typeof legalMatchSchema>;

const nullableIso = z.string().datetime({ offset: true }).nullable();

export const authorityMatchSchema = z.object({
  id: z.string(),
  authorityId: z.string(),
  name: z.string(),
  channelName: z.string(),
  url: z.string().url(),
  scope: z.string(),
  fit: z.enum(["primary", "conditional", "support"]),
  verificationStatus: sourceStatusSchema,
  lastCheckedAt: nullableIso,
  nextReviewAt: nullableIso,
  notes: z.string(),
  contactNote: z.string().optional(),
});
export type AuthorityMatch = z.infer<typeof authorityMatchSchema>;

export const draftVerificationIssueSchema = z.object({
  code: z.string(),
  severity: z.enum(["blocking", "warning"]),
  claim: z.string().optional(),
  message: z.string(),
});
export type DraftVerificationIssue = z.infer<typeof draftVerificationIssueSchema>;

export const draftClaimSchema = z.object({
  id: z.string(),
  text: z.string(),
  basis: z.enum(["user_fact", "user_assertion", "official_source", "system_note", "ocr_extracted"]),
  sourceRefs: z.array(z.string()),
  provenance: provenanceSchema,
});
export type DraftClaim = z.infer<typeof draftClaimSchema>;

export const draftVerificationSchema = z.object({
  passed: z.boolean(),
  checkedAt: isoString,
  issues: z.array(draftVerificationIssueSchema),
  claimCount: z.number().int().nonnegative(),
  mappedClaimCount: z.number().int().nonnegative(),
});
export type DraftVerification = z.infer<typeof draftVerificationSchema>;

export const draftSchema = z.object({
  id: z.string(),
  version: z.number().int().positive(),
  title: z.string(),
  body: z.string(),
  language: languageSchema,
  claims: z.array(draftClaimSchema),
  verification: draftVerificationSchema,
  editedByUser: z.boolean(),
  createdAt: isoString,
  updatedAt: isoString,
});
export type Draft = z.infer<typeof draftSchema>;

export const approvalRecordSchema = z.object({
  id: z.string(),
  action: z.enum(["open_official_channel"]),
  payloadHash: z.string(),
  decision: z.enum(["approved", "rejected"]),
  note: z.string().optional(),
  decidedAt: isoString,
});

export type ApprovalRecord = z.infer<typeof approvalRecordSchema>;

export const pendingApprovalSchema = z.object({
  id: z.string(),
  action: z.enum(["open_official_channel"]),
  title: z.string(),
  summary: z.string(),
  whatWillBeShared: z.array(z.string()),
  payloadPreview: z.string(),
  channelName: z.string(),
  channelUrl: z.string().url(),
  draftId: z.string(),
  draftVersion: z.number().int().positive(),
  payloadHash: z.string(),
  createdAt: isoString,
});
export type PendingApproval = z.infer<typeof pendingApprovalSchema>;

export const pendingQuestionSchema = z.object({
  id: z.string(),
  question: z.string(),
  reason: z.string(),
  kind: z.enum(["clarification", "location", "evidence_confirmation", "missing_fact"]),
  options: z.array(z.string()).optional(),
  allowFreeText: z.boolean(),
  targetEvidenceId: z.string().optional(),
  createdAt: isoString,
});
export type PendingQuestion = z.infer<typeof pendingQuestionSchema>;

export const clarificationSchema = z.object({
  id: z.string(),
  questionId: z.string(),
  answer: z.string(),
  kind: pendingQuestionSchema.shape.kind,
  createdAt: isoString,
});

export const officialChannelSchema = z.object({
  authorityName: z.string(),
  channelName: z.string(),
  url: z.string().url(),
  instructions: z.array(z.string()),
  handoffReadyAt: isoString,
  openedAt: isoString.optional(),
  isSimulation: z.boolean().default(false),
});
export type OfficialChannel = z.infer<typeof officialChannelSchema>;

export const followUpSchema = z.object({
  id: z.string(),
  dueAt: isoString,
  note: z.string(),
  status: z.enum(["scheduled", "done", "cancelled"]),
  createdAt: isoString,
});

export const referenceSchema = z.object({
  number: z.string().optional(),
  channel: z.string().optional(),
  submittedAt: isoString,
  confirmedByUser: z.literal(true),
});

export const legalCandidateSchema = z.object({
  recordId: z.string(),
  score: z.number().min(0).max(1),
  effectiveStatus: sourceStatusSchema,
});
export type LegalCandidate = z.infer<typeof legalCandidateSchema>;

export const caseConsentStateSchema = z.object({
  aiProcessing: z.boolean().default(false),
  evidenceStorage: z.boolean().default(false),
  locationAccess: z.boolean().default(false),
  researchModelImprovement: z.boolean().default(false),
});
export type CaseConsentState = z.infer<typeof caseConsentStateSchema>;

export const budgetSchema = z.object({
  steps: z.number().int().nonnegative(),
  plannerCalls: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
  maxSteps: z.number().int().positive(),
  maxPlannerCalls: z.number().int().positive(),
});

export const caseStateSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string(),
  createdAt: isoString,
  updatedAt: isoString,
  title: z.string(),
  description: z.string(),
  language: languageSchema,
  domain: domainIdSchema.nullable(),
  status: caseStatusSchema,
  isDemo: z.boolean().default(false),
  demoScenarioId: z.string().nullable().default(null),
  objective: z.string(),
  classification: classificationSchema.nullable().default(null),
  urgency: urgencySchema.nullable().default(null),
  location: caseLocationSchema.nullable().default(null),
  facts: z.array(caseFactSchema).default([]),
  evidence: z.array(evidenceSchema).default([]),
  food: foodAnalysisSchema.nullable().default(null),
  findings: z.array(findingSchema).default([]),
  legalCandidates: z.array(legalCandidateSchema).default([]),
  legalRetrievalDone: z.boolean().default(false),
  legalVerified: z.boolean().default(false),
  legalMatches: z.array(legalMatchSchema).default([]),
  authorities: z.array(authorityMatchSchema).default([]),
  consents: caseConsentStateSchema.default({
    aiProcessing: false,
    evidenceStorage: false,
    locationAccess: false,
    researchModelImprovement: false,
  }),
  draft: draftSchema.nullable().default(null),
  pendingApproval: pendingApprovalSchema.nullable().default(null),
  approvals: z.array(approvalRecordSchema).default([]),
  pendingQuestion: pendingQuestionSchema.nullable().default(null),
  clarifications: z.array(clarificationSchema).default([]),
  officialChannel: officialChannelSchema.nullable().default(null),
  reference: referenceSchema.nullable().default(null),
  followUp: followUpSchema.nullable().default(null),
  flags: z.array(z.string()).default([]),
  budget: budgetSchema,
  summary: z.string().nullable().default(null),
  nextAction: z.string().nullable().default(null),
  lastRunAt: isoString.nullable().default(null),
});
export type CaseState = z.infer<typeof caseStateSchema>;

/* ── Events and service DTOs ─────────────────────────────────────────────── */

export const eventStatusSchema = z.enum([
  "active",
  "done",
  "needs_user",
  "blocked",
  "emergency",
  "info",
  "error",
]);
export type EventStatus = z.infer<typeof eventStatusSchema>;

export const agentEventSchema = z.object({
  id: z.string(),
  caseId: z.string(),
  seq: z.number().int().nonnegative(),
  step: z.number().int().nonnegative().nullable().optional(),
  at: isoString,
  phase: z.enum(["system", "step"]),
  type: z.enum([
    "run.started",
    "emergency.detected",
    "step.planned",
    "step.completed",
    "step.failed",
    "plan.invalid",
    "planner.fallback",
    "loop.detected",
    "no_progress",
    "budget.exhausted",
    "run.paused",
    "run.completed",
    "run.failed",
    "approval.recorded",
    "evidence.added",
    "branch.note",
    "status.changed",
    "follow_up.updated",
    "handoff.opened",
  ]),
  tool: z.string().optional(),
  title: z.string(),
  summary: z.string(),
  reason: z.string().optional(),
  args: z.record(z.string(), z.unknown()).optional(),
  observation: z.string().optional(),
  output: z.record(z.string(), z.unknown()).optional(),
  provenance: provenanceSchema.optional(),
  status: eventStatusSchema,
  durationMs: z.number().nonnegative().optional(),
  errorCode: z.string().optional(),
});
export type AgentEvent = z.infer<typeof agentEventSchema>;

export const caseSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  domain: domainIdSchema.nullable(),
  category: z.string().nullable(),
  categoryLabel: z.string().nullable(),
  status: caseStatusSchema,
  urgency: z.enum(["emergency", "urgent", "routine"]).nullable(),
  descriptionSnippet: z.string(),
  createdAt: isoString,
  updatedAt: isoString,
  isDemo: z.boolean(),
});
export type CaseSummary = z.infer<typeof caseSummarySchema>;

export const caseRecordSchema = z.object({
  state: caseStateSchema,
  events: z.array(agentEventSchema),
});
export type CaseRecord = z.infer<typeof caseRecordSchema>;

export const consentRecordSchema = z.object({
  purpose: z.string(),
  granted: z.boolean(),
  noticeVersion: z.string(),
  recordedAt: isoString,
});
export type ConsentRecord = z.infer<typeof consentRecordSchema>;

export const reviewItemSchema = z.object({
  id: z.string(),
  caseId: z.string().nullable(),
  source: z.enum(["classification", "evidence", "planner"]),
  inputText: z.string(),
  predictedLabel: z.string(),
  confidence: z.number().min(0).max(1),
  modelVersion: z.string(),
  status: z.enum(["pending", "corrected", "confirmed", "rejected"]),
  correctedLabel: z.string().nullable(),
  reviewerNote: z.string().nullable(),
  reviewedAt: isoString.nullable(),
  createdAt: isoString,
});
export type ReviewItem = z.infer<typeof reviewItemSchema>;
