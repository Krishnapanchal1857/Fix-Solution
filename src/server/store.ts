import type {
  AgentEvent,
  CaseRecord,
  CaseState,
  CaseSummary,
  ConsentRecord,
  EvidenceItem,
  ReviewItem,
} from "@/domain/schemas";
import { summarizeCase } from "@/domain/state";

export type AppRole = "user" | "reviewer" | "admin";

export const GUEST_EMAIL_DOMAIN = "guest.fixsolution.invalid";

/** Deterministic placeholder address for a guest row (never mailable). */
export function guestEmailFor(userId: string): string {
  return `guest+${userId.toLowerCase()}@${GUEST_EMAIL_DOMAIN}`;
}

export function isGuestUserId(userId: string): boolean {
  return /^usr_[a-f0-9]{24}$/.test(userId);
}

export function isGuestEmail(email: string | null | undefined): boolean {
  return Boolean(email && email.toLowerCase().endsWith(`@${GUEST_EMAIL_DOMAIN}`));
}

export function coerceRole(value: unknown): AppRole {
  return value === "admin" || value === "reviewer" ? value : "user";
}

export interface UserRecord {
  id: string;
  /** Account display name; guests default to "Guest" until they choose one. */
  name: string;
  email: string | null;
  emailVerified: boolean;
  image: string | null;
  role: AppRole;
  preferredLanguage: string;
  /** True for legacy cookie guests, false for Better Auth accounts. */
  isGuest: boolean;
  phoneHash: string | null;
  phoneVerifiedAt: string | null;
  phoneMasked: string | null;
  createdAt: string;
}

export interface UserPatch {
  name?: string | null;
  image?: string | null;
  preferredLanguage?: string;
  phoneHash?: string | null;
  phoneVerifiedAt?: string | null;
  phoneMasked?: string | null;
}

export interface ProfilePreferences {
  theme: string;
  language: string;
  shareLocation: boolean;
  dataSharing: boolean;
  researchModelImprovement: boolean;
  evidenceRetentionDays: number;
  notifications: {
    emailUpdates: boolean;
    followUpReminders: boolean;
    productUpdates: boolean;
  };
}

export interface ProfilePreferencesPatch {
  theme?: string;
  language?: string;
  shareLocation?: boolean;
  dataSharing?: boolean;
  researchModelImprovement?: boolean;
  evidenceRetentionDays?: number;
  notifications?: Partial<ProfilePreferences["notifications"]>;
}

export interface ConsentHistoryEntry {
  id: string;
  caseId: string | null;
  purpose: string;
  granted: boolean;
  noticeVersion: string;
  recordedAt: string;
  scope: "account" | "case";
}

export interface LoginHistoryEntry {
  at: string;
  action: string;
  userAgent: string | null;
  ipHash: string | null;
}

export interface AuditInput {
  actorRef: string;
  action: string;
  targetType: string;
  targetRef?: string;
  metadata?: Record<string, unknown>;
}

export interface NewReviewItemInput {
  caseId: string | null;
  source: ReviewItem["source"];
  inputText: string;
  predictedLabel: string;
  confidence: number;
  modelVersion: string;
}

export interface ReviewUpdate {
  status: ReviewItem["status"];
  correctedLabel: string | null;
  reviewerNote: string | null;
  reviewedAt: string;
}

export interface ApprovalRow {
  id: string;
  action: string;
  payloadHash: string;
  decision: string;
  note?: string;
  decidedAt: string;
}

export interface RunInfo {
  planner: string;
  model: string | null;
}

export interface RunFinishInfo {
  status: string;
  stepCount: number;
  plannerCalls: number;
  toolCalls: number;
  errorCode?: string;
}

/**
 * Persistence port for FixSolution. The production adapter is Prisma/PostgreSQL;
 * the memory adapter exists for tests, the reference demo and offline development.
 */
export interface CaseStore {
  readonly kind: "memory" | "postgres";

  /* Users (guest sessions and account profiles) */
  ensureUser(userId: string, now?: Date): Promise<UserRecord>;
  getUser(userId: string): Promise<UserRecord | null>;
  updateUser(userId: string, patch: UserPatch): Promise<UserRecord | null>;

  /* Profile preferences, consents and security history */
  getPreferences(userId: string): Promise<ProfilePreferences>;
  updatePreferences(userId: string, patch: ProfilePreferencesPatch): Promise<ProfilePreferences>;
  recordUserConsent(
    userId: string,
    input: { purpose: string; granted: boolean; noticeVersion: string; recordedAt?: string },
  ): Promise<ConsentHistoryEntry>;
  listConsentHistory(userId: string): Promise<ConsentHistoryEntry[]>;
  claimGuestData(guestId: string, accountId: string): Promise<{ casesMoved: number }>;
  listLoginHistory(userId: string, limit?: number): Promise<LoginHistoryEntry[]>;

  /* Cases */
  createCase(ownerId: string, state: CaseState, consents: ConsentRecord[]): Promise<void>;
  getCase(ownerId: string, caseId: string): Promise<CaseRecord | null>;
  listCases(ownerId: string): Promise<CaseSummary[]>;
  saveState(ownerId: string, state: CaseState): Promise<boolean>;
  appendEvent(ownerId: string, caseId: string, event: AgentEvent): Promise<void>;
  deleteCase(ownerId: string, caseId: string): Promise<boolean>;
  recordConsent(ownerId: string, caseId: string, consent: ConsentRecord): Promise<void>;
  recordApproval(ownerId: string, caseId: string, approval: ApprovalRow): Promise<void>;
  recordEvidence(ownerId: string, caseId: string, item: EvidenceItem, storageKey: string, metadataStripped: boolean): Promise<void>;

  /* Runs (audit of agent executions) */
  createRun(ownerId: string, caseId: string, info: RunInfo): Promise<string>;
  finishRun(runId: string, info: RunFinishInfo): Promise<void>;

  /* Human review queue */
  createReviewItem(input: NewReviewItemInput): Promise<ReviewItem>;
  listReviewItems(): Promise<ReviewItem[]>;
  getReviewItem(id: string): Promise<ReviewItem | null>;
  updateReviewItem(id: string, patch: ReviewUpdate): Promise<ReviewItem | null>;

  /* Audit trail (internal references only) */
  recordAudit(input: AuditInput): Promise<void>;

  /**
   * Withdraw-all / account deletion: removes every case owned by the user
   * (with its events, runs, approvals, consents and evidence metadata rows via
   * cascade) and the user row itself, including account sessions if present.
   */
  deleteAllUserData(userId: string): Promise<{ casesDeleted: number }>;
}

export function toSummary(state: CaseState): CaseSummary {
  return summarizeCase(state);
}
