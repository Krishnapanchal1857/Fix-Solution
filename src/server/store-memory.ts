import type {
  AgentEvent,
  CaseRecord,
  CaseState,
  CaseSummary,
  ConsentRecord,
  EvidenceItem,
  ReviewItem,
} from "@/domain/schemas";
import { newId, summarizeCase } from "@/domain/state";
import type {
  ApprovalRow,
  AuditInput,
  CaseStore,
  NewReviewItemInput,
  ReviewUpdate,
  RunFinishInfo,
  RunInfo,
  UserRecord,
} from "./store";

interface StoredCase {
  ownerId: string;
  state: CaseState;
  events: AgentEvent[];
}

interface StoredRun {
  id: string;
  ownerId: string;
  caseId: string;
  info: RunInfo;
  startedAt: string;
  finished?: RunFinishInfo & { finishedAt: string };
}

/**
 * Ephemeral in-process store. Explicitly selected for development/tests via
 * STORAGE_MODE=memory. Data is lost on restart and is not shared between instances.
 */
export class MemoryCaseStore implements CaseStore {
  readonly kind = "memory" as const;
  private readonly users = new Map<string, UserRecord>();
  private readonly cases = new Map<string, StoredCase>();
  private readonly reviewItems = new Map<string, ReviewItem>();
  private readonly runs = new Map<string, StoredRun>();
  private readonly audits: Array<AuditInput & { at: string }> = [];
  private nowFn: () => Date;

  constructor(options: { now?: () => Date } = {}) {
    this.nowFn = options.now ?? (() => new Date());
  }

  /* Users */
  async ensureUser(userId: string, now = this.nowFn()): Promise<UserRecord> {
    const existing = this.users.get(userId);
    if (existing) return { ...existing };
    const created: UserRecord = {
      id: userId,
      displayName: null,
      phoneHash: null,
      phoneVerifiedAt: null,
      phoneMasked: null,
      createdAt: now.toISOString(),
    };
    this.users.set(userId, created);
    return { ...created };
  }

  async getUser(userId: string): Promise<UserRecord | null> {
    const user = this.users.get(userId);
    return user ? { ...user } : null;
  }

  async updateUser(
    userId: string,
    patch: {
      displayName?: string | null;
      phoneHash?: string | null;
      phoneVerifiedAt?: string | null;
      phoneMasked?: string | null;
    },
  ): Promise<UserRecord | null> {
    const user = this.users.get(userId);
    if (!user) return null;
    if (patch.displayName !== undefined) user.displayName = patch.displayName;
    if (patch.phoneHash !== undefined) user.phoneHash = patch.phoneHash;
    if (patch.phoneVerifiedAt !== undefined) user.phoneVerifiedAt = patch.phoneVerifiedAt;
    if (patch.phoneMasked !== undefined) user.phoneMasked = patch.phoneMasked;
    return { ...user };
  }

  /* Cases */
  async createCase(ownerId: string, state: CaseState, _consents: ConsentRecord[]): Promise<void> {
    if (this.cases.has(state.id)) throw new Error(`Case ${state.id} already exists.`);
    this.cases.set(state.id, { ownerId, state: structuredClone(state), events: [] });
  }

  async getCase(ownerId: string, caseId: string): Promise<CaseRecord | null> {
    const entry = this.cases.get(caseId);
    if (!entry || entry.ownerId !== ownerId) return null;
    return { state: structuredClone(entry.state), events: structuredClone(entry.events) };
  }

  async listCases(ownerId: string): Promise<CaseSummary[]> {
    const own = Array.from(this.cases.values()).filter((c) => c.ownerId === ownerId);
    return own
      .map((c) => summarizeCase(c.state))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async saveState(ownerId: string, state: CaseState): Promise<boolean> {
    const entry = this.cases.get(state.id);
    if (!entry || entry.ownerId !== ownerId) return false;
    entry.state = structuredClone(state);
    return true;
  }

  async appendEvent(ownerId: string, caseId: string, event: AgentEvent): Promise<void> {
    const entry = this.cases.get(caseId);
    if (!entry || entry.ownerId !== ownerId) return;
    if (entry.events.some((e) => e.seq === event.seq)) return;
    entry.events.push(structuredClone(event));
  }

  async deleteCase(ownerId: string, caseId: string): Promise<boolean> {
    const entry = this.cases.get(caseId);
    if (!entry || entry.ownerId !== ownerId) return false;
    this.cases.delete(caseId);
    for (const [id, run] of this.runs) {
      if (run.caseId === caseId) this.runs.delete(id);
    }
    return true;
  }

  async recordConsent(_ownerId: string, _caseId: string, _consent: ConsentRecord): Promise<void> {
    /* Consent records live inside the case state document in the memory adapter. */
  }

  async recordApproval(_ownerId: string, _caseId: string, _approval: ApprovalRow): Promise<void> {
    /* Approval records live inside the case state document in the memory adapter. */
  }

  async recordEvidence(
    _ownerId: string,
    _caseId: string,
    _item: EvidenceItem,
    _storageKey: string,
    _metadataStripped: boolean,
  ): Promise<void> {
    /* Evidence metadata lives inside the case state document in the memory adapter. */
  }

  /* Runs */
  async createRun(ownerId: string, caseId: string, info: RunInfo): Promise<string> {
    const id = newId("run");
    this.runs.set(id, { id, ownerId, caseId, info, startedAt: this.nowFn().toISOString() });
    if (this.runs.size > 500) {
      const oldest = this.runs.keys().next().value;
      if (oldest) this.runs.delete(oldest);
    }
    return id;
  }

  async finishRun(runId: string, info: RunFinishInfo): Promise<void> {
    const run = this.runs.get(runId);
    if (run) run.finished = { ...info, finishedAt: this.nowFn().toISOString() };
  }

  /** Test helper: inspect recorded runs without exposing them through the port. */
  runsForCase(caseId: string): StoredRun[] {
    return Array.from(this.runs.values()).filter((r) => r.caseId === caseId);
  }

  /* Review queue */
  async createReviewItem(input: NewReviewItemInput): Promise<ReviewItem> {
    const item: ReviewItem = {
      id: newId("rev"),
      caseId: input.caseId,
      source: input.source,
      inputText: input.inputText.slice(0, 400),
      predictedLabel: input.predictedLabel,
      confidence: input.confidence,
      modelVersion: input.modelVersion,
      status: "pending",
      correctedLabel: null,
      reviewerNote: null,
      reviewedAt: null,
      createdAt: this.nowFn().toISOString(),
    };
    this.reviewItems.set(item.id, item);
    return { ...item };
  }

  async listReviewItems(): Promise<ReviewItem[]> {
    return Array.from(this.reviewItems.values())
      .map((item) => ({ ...item }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getReviewItem(id: string): Promise<ReviewItem | null> {
    const item = this.reviewItems.get(id);
    return item ? { ...item } : null;
  }

  async updateReviewItem(id: string, patch: ReviewUpdate): Promise<ReviewItem | null> {
    const item = this.reviewItems.get(id);
    if (!item) return null;
    item.status = patch.status;
    item.correctedLabel = patch.correctedLabel;
    item.reviewerNote = patch.reviewerNote;
    item.reviewedAt = patch.reviewedAt;
    return { ...item };
  }

  /* Audit */
  async recordAudit(input: AuditInput): Promise<void> {
    this.audits.push({ ...input, at: this.nowFn().toISOString() });
    if (this.audits.length > 2000) this.audits.shift();
  }

  /** Test helper: read audit rows. */
  auditTrail(): Array<AuditInput & { at: string }> {
    return this.audits.map((a) => ({ ...a }));
  }

  async deleteAllUserData(userId: string): Promise<{ casesDeleted: number }> {
    let casesDeleted = 0;
    for (const [caseId, entry] of Array.from(this.cases.entries())) {
      if (entry.ownerId !== userId) continue;
      this.cases.delete(caseId);
      casesDeleted += 1;
      for (const [runId, run] of Array.from(this.runs.entries())) {
        if (run.caseId === caseId) this.runs.delete(runId);
      }
    }
    this.users.delete(userId);
    return { casesDeleted };
  }
}
