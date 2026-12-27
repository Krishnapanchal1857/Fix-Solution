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
import {
  isGuestUserId,
  type ApprovalRow,
  type AuditInput,
  type CaseStore,
  type ConsentHistoryEntry,
  type LoginHistoryEntry,
  type NewReviewItemInput,
  type ProfilePreferences,
  type ProfilePreferencesPatch,
  type ReviewUpdate,
  type RunFinishInfo,
  type RunInfo,
  type UserPatch,
  type UserRecord,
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

type StoredConsent = ConsentHistoryEntry & { userId?: string };

const DEFAULT_PREFERENCES: ProfilePreferences = {
  theme: "dark",
  language: "en",
  shareLocation: false,
  dataSharing: false,
  researchModelImprovement: false,
  evidenceRetentionDays: 30,
  notifications: { emailUpdates: true, followUpReminders: true, productUpdates: false },
};

/**
 * Ephemeral in-process store. Explicitly selected for development/tests via
 * STORAGE_MODE=memory. Data is lost on restart and is not shared between instances.
 * Account sign-in (Better Auth) requires PostgreSQL; this adapter serves guest
 * sessions and unit tests.
 */
export class MemoryCaseStore implements CaseStore {
  readonly kind = "memory" as const;
  private readonly users = new Map<string, UserRecord>();
  private readonly preferences = new Map<string, ProfilePreferences>();
  private readonly cases = new Map<string, StoredCase>();
  private readonly reviewItems = new Map<string, ReviewItem>();
  private readonly runs = new Map<string, StoredRun>();
  private readonly audits: Array<AuditInput & { at: string }> = [];
  private readonly consents: StoredConsent[] = [];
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
      name: "Guest",
      email: null,
      emailVerified: false,
      image: null,
      role: "user",
      preferredLanguage: "en",
      isGuest: isGuestUserId(userId),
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

  async updateUser(userId: string, patch: UserPatch): Promise<UserRecord | null> {
    const user = this.users.get(userId);
    if (!user) return null;
    if (patch.name !== undefined) user.name = patch.name?.trim() ? patch.name.trim().slice(0, 60) : "Guest";
    if (patch.image !== undefined) user.image = patch.image;
    if (patch.preferredLanguage !== undefined) user.preferredLanguage = patch.preferredLanguage;
    if (patch.phoneHash !== undefined) user.phoneHash = patch.phoneHash;
    if (patch.phoneVerifiedAt !== undefined) user.phoneVerifiedAt = patch.phoneVerifiedAt;
    if (patch.phoneMasked !== undefined) user.phoneMasked = patch.phoneMasked;
    return { ...user };
  }

  /* Preferences / consents / security history */
  private prefsFor(userId: string): ProfilePreferences {
    const existing = this.preferences.get(userId);
    if (existing) return existing;
    const user = this.users.get(userId);
    const created: ProfilePreferences = {
      ...DEFAULT_PREFERENCES,
      language: user?.preferredLanguage ?? "en",
      notifications: { ...DEFAULT_PREFERENCES.notifications },
    };
    this.preferences.set(userId, created);
    return created;
  }

  async getPreferences(userId: string): Promise<ProfilePreferences> {
    const prefs = this.prefsFor(userId);
    return { ...prefs, notifications: { ...prefs.notifications } };
  }

  async updatePreferences(userId: string, patch: ProfilePreferencesPatch): Promise<ProfilePreferences> {
    const prefs = this.prefsFor(userId);
    if (patch.theme !== undefined) prefs.theme = patch.theme;
    if (patch.language !== undefined) {
      prefs.language = patch.language;
      const user = this.users.get(userId);
      if (user) user.preferredLanguage = patch.language;
    }
    if (patch.shareLocation !== undefined) prefs.shareLocation = patch.shareLocation;
    if (patch.dataSharing !== undefined) prefs.dataSharing = patch.dataSharing;
    if (patch.researchModelImprovement !== undefined) prefs.researchModelImprovement = patch.researchModelImprovement;
    if (patch.evidenceRetentionDays !== undefined) prefs.evidenceRetentionDays = patch.evidenceRetentionDays;
    if (patch.notifications) prefs.notifications = { ...prefs.notifications, ...patch.notifications };
    return { ...prefs, notifications: { ...prefs.notifications } };
  }

  async recordUserConsent(
    userId: string,
    input: { purpose: string; granted: boolean; noticeVersion: string; recordedAt?: string },
  ): Promise<ConsentHistoryEntry> {
    const entry: ConsentHistoryEntry = {
      id: newId("cns"),
      caseId: null,
      purpose: input.purpose,
      granted: input.granted,
      noticeVersion: input.noticeVersion,
      recordedAt: input.recordedAt ?? this.nowFn().toISOString(),
      scope: "account",
    };
    this.consents.push({ ...entry, userId });
    return entry;
  }

  async listConsentHistory(userId: string): Promise<ConsentHistoryEntry[]> {
    return this.consents
      .filter((entry) => {
        if (entry.scope === "account") return entry.userId === userId;
        const stored = entry.caseId ? this.cases.get(entry.caseId) : undefined;
        return Boolean(stored && stored.ownerId === userId);
      })
      .map((entry) => ({ ...entry }))
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  }

  async claimGuestData(guestId: string, accountId: string): Promise<{ casesMoved: number }> {
    if (guestId === accountId) return { casesMoved: 0 };
    let casesMoved = 0;
    for (const entry of this.cases.values()) {
      if (entry.ownerId !== guestId) continue;
      entry.ownerId = accountId;
      casesMoved += 1;
    }
    for (const entry of this.consents) {
      if (entry.userId === guestId) entry.userId = accountId;
    }
    const guest = this.users.get(guestId);
    if (guest) {
      await this.ensureUser(accountId, new Date(guest.createdAt));
      this.users.delete(guestId);
    }
    return { casesMoved };
  }

  async listLoginHistory(userId: string, limit = 15): Promise<LoginHistoryEntry[]> {
    return this.audits
      .filter((a) => a.actorRef === userId && a.action === "auth.login")
      .slice(-limit)
      .reverse()
      .map((a) => ({
        at: a.at,
        action: a.action,
        userAgent: typeof a.metadata?.userAgent === "string" ? a.metadata.userAgent : null,
        ipHash: typeof a.metadata?.ipHash === "string" ? a.metadata.ipHash : null,
      }));
  }

  /* Cases */
  async createCase(ownerId: string, state: CaseState, consents: ConsentRecord[]): Promise<void> {
    if (this.cases.has(state.id)) throw new Error(`Case ${state.id} already exists.`);
    this.cases.set(state.id, { ownerId, state: structuredClone(state), events: [] });
    for (const consent of consents) {
      this.consents.push({
        id: newId("cns"),
        caseId: state.id,
        purpose: consent.purpose,
        granted: consent.granted,
        noticeVersion: consent.noticeVersion,
        recordedAt: consent.recordedAt,
        scope: "case",
      });
    }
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

  async recordConsent(ownerId: string, caseId: string, consent: ConsentRecord): Promise<void> {
    const entry = this.cases.get(caseId);
    if (!entry || entry.ownerId !== ownerId) return;
    this.consents.push({
      id: newId("cns"),
      caseId,
      purpose: consent.purpose,
      granted: consent.granted,
      noticeVersion: consent.noticeVersion,
      recordedAt: consent.recordedAt,
      scope: "case",
    });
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
    for (let i = this.consents.length - 1; i >= 0; i -= 1) {
      const entry = this.consents[i]!;
      const caseEntry = entry.caseId ? this.cases.get(entry.caseId) : undefined;
      if (entry.userId === userId || (entry.caseId !== null && !caseEntry)) this.consents.splice(i, 1);
    }
    this.preferences.delete(userId);
    this.users.delete(userId);
    return { casesDeleted };
  }
}
