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

export interface UserRecord {
  id: string;
  displayName: string | null;
  phoneHash: string | null;
  phoneVerifiedAt: string | null;
  phoneMasked: string | null;
  createdAt: string;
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

  /* Users (guest sessions) */
  ensureUser(userId: string, now?: Date): Promise<UserRecord>;
  getUser(userId: string): Promise<UserRecord | null>;
  updateUser(
    userId: string,
    patch: {
      displayName?: string | null;
      phoneHash?: string | null;
      phoneVerifiedAt?: string | null;
      phoneMasked?: string | null;
    },
  ): Promise<UserRecord | null>;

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
  recordAudit(input: AuditInput): Promise<void>

  /**
   * Withdraw-all / account deletion for a guest session: removes every case
   * owned by the user (with its events, runs, approvals, consents and evidence
   * metadata rows via cascade) and the user row itself.
   */
  deleteAllUserData(userId: string): Promise<{ casesDeleted: number }>;
}

export function toSummary(state: CaseState): CaseSummary {
  return summarizeCase(state);
}
