import type { Prisma, PrismaClient } from "@prisma/client";
import type {
  AgentEvent,
  CaseRecord,
  CaseState,
  CaseSummary,
  ConsentRecord,
  EvidenceItem,
  ReviewItem,
} from "@/domain/schemas";
import { agentEventSchema, caseStateSchema } from "@/domain/schemas";
import { summarizeCase } from "@/domain/state";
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

type UserRow = {
  id: string;
  displayName: string | null;
  phoneHash: string | null;
  phoneMasked: string | null;
  phoneVerifiedAt: Date | null;
  createdAt: Date;
};

type ReviewRow = {
  id: string;
  caseId: string | null;
  source: string;
  inputText: string;
  predictedLabel: string;
  confidence: number;
  modelVersion: string;
  status: string;
  correctedLabel: string | null;
  reviewerNote: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
};

function mapUser(row: UserRow): UserRecord {
  return {
    id: row.id,
    displayName: row.displayName,
    phoneHash: row.phoneHash,
    phoneMasked: row.phoneMasked,
    phoneVerifiedAt: row.phoneVerifiedAt ? row.phoneVerifiedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapReview(row: ReviewRow): ReviewItem {
  return {
    id: row.id,
    caseId: row.caseId,
    source: row.source as ReviewItem["source"],
    inputText: row.inputText,
    predictedLabel: row.predictedLabel,
    confidence: row.confidence,
    modelVersion: row.modelVersion,
    status: row.status as ReviewItem["status"],
    correctedLabel: row.correctedLabel,
    reviewerNote: row.reviewerNote,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/**
 * PostgreSQL adapter using Prisma. The full validated CaseState document is
 * stored in Case.state (JSONB); indexed columns duplicate lookup fields only.
 * Events are append-only rows in AgentEvent (model CaseEvent).
 *
 * Note: this adapter is type-checked and generated, but could not be executed
 * against a live PostgreSQL server in the build environment (see docs).
 */
export class PrismaCaseStore implements CaseStore {
  readonly kind = "postgres" as const;

  constructor(private readonly prisma: PrismaClient) {}

  static async connect(databaseUrl: string): Promise<PrismaCaseStore> {
    // Loaded lazily so builds and memory-mode tests never construct a Prisma client.
    const { PrismaClient: Client } = await import("@prisma/client");
    const client = new Client({ datasources: { db: { url: databaseUrl } } });
    return new PrismaCaseStore(client);
  }

  async disconnect(): Promise<void> {
    await this.prisma.$disconnect();
  }

  /* Users */
  async ensureUser(userId: string): Promise<UserRecord> {
    const row = await this.prisma.user.upsert({
      where: { id: userId },
      update: {},
      create: { id: userId },
    });
    return mapUser(row);
  }

  async getUser(userId: string): Promise<UserRecord | null> {
    const row = await this.prisma.user.findUnique({ where: { id: userId } });
    return row ? mapUser(row) : null;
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
    const existing = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!existing) return null;
    const row = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
        ...(patch.phoneHash !== undefined ? { phoneHash: patch.phoneHash } : {}),
        ...(patch.phoneMasked !== undefined ? { phoneMasked: patch.phoneMasked } : {}),
        ...(patch.phoneVerifiedAt !== undefined
          ? { phoneVerifiedAt: patch.phoneVerifiedAt ? new Date(patch.phoneVerifiedAt) : null }
          : {}),
      },
    });
    return mapUser(row);
  }

  /* Cases */
  async createCase(ownerId: string, state: CaseState, consents: ConsentRecord[]): Promise<void> {
    await this.prisma.case.create({
      data: {
        id: state.id,
        ownerId,
        domain: state.domain ?? "unassigned",
        title: state.title,
        status: state.status,
        language: state.language,
        urgency: state.urgency?.level ?? "routine",
        state: json(state),
        createdAt: new Date(state.createdAt),
        updatedAt: new Date(state.updatedAt),
        consents: {
          create: consents.map((c) => ({
            purpose: c.purpose,
            granted: c.granted,
            noticeVersion: c.noticeVersion,
            recordedAt: new Date(c.recordedAt),
          })),
        },
      },
    });
  }

  async getCase(ownerId: string, caseId: string): Promise<CaseRecord | null> {
    const row = await this.prisma.case.findFirst({
      where: { id: caseId, ownerId, deletedAt: null },
      include: { events: { orderBy: { seq: "asc" } } },
    });
    if (!row) return null;
    const parsedState = caseStateSchema.safeParse(row.state);
    if (!parsedState.success) return null;
    const events: AgentEvent[] = [];
    for (const eventRow of row.events) {
      const parsedEvent = agentEventSchema.safeParse(eventRow.payload);
      if (parsedEvent.success) events.push(parsedEvent.data);
    }
    return { state: parsedState.data, events };
  }

  async listCases(ownerId: string): Promise<CaseSummary[]> {
    const rows = await this.prisma.case.findMany({
      where: { ownerId, deletedAt: null },
      orderBy: { updatedAt: "desc" },
      take: 100,
      select: { state: true },
    });
    const summaries: CaseSummary[] = [];
    for (const row of rows) {
      const parsed = caseStateSchema.safeParse(row.state);
      if (parsed.success) summaries.push(summarizeCase(parsed.data));
    }
    return summaries;
  }

  async saveState(ownerId: string, state: CaseState): Promise<boolean> {
    const result = await this.prisma.case.updateMany({
      where: { id: state.id, ownerId, deletedAt: null },
      data: {
        domain: state.domain ?? "unassigned",
        title: state.title,
        status: state.status,
        language: state.language,
        urgency: state.urgency?.level ?? "routine",
        state: json(state),
        updatedAt: new Date(state.updatedAt),
        version: { increment: 1 },
      },
    });
    return result.count > 0;
  }

  private async ownsCase(ownerId: string, caseId: string): Promise<boolean> {
    const row = await this.prisma.case.findFirst({
      where: { id: caseId, ownerId, deletedAt: null },
      select: { id: true },
    });
    return Boolean(row);
  }

  async appendEvent(ownerId: string, caseId: string, event: AgentEvent): Promise<void> {
    const owned = await this.ownsCase(ownerId, caseId);
    if (!owned) return;
    try {
      await this.prisma.caseEvent.create({
        data: {
          id: event.id,
          caseId,
          seq: event.seq,
          type: event.type,
          tool: event.tool ?? null,
          summary: event.summary,
          payload: json(event),
          createdAt: new Date(event.at),
        },
      });
    } catch (error) {
      // Idempotent append: a duplicate (caseId, seq) is already recorded.
      if (typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002") {
        return;
      }
      throw error;
    }
  }

  async deleteCase(ownerId: string, caseId: string): Promise<boolean> {
    const result = await this.prisma.case.deleteMany({ where: { id: caseId, ownerId } });
    return result.count > 0;
  }

  async recordConsent(ownerId: string, caseId: string, consent: ConsentRecord): Promise<void> {
    if (!(await this.ownsCase(ownerId, caseId))) return;
    await this.prisma.consentRecord.create({
      data: {
        caseId,
        purpose: consent.purpose,
        granted: consent.granted,
        noticeVersion: consent.noticeVersion,
        recordedAt: new Date(consent.recordedAt),
      },
    });
  }

  async recordApproval(ownerId: string, caseId: string, approval: ApprovalRow): Promise<void> {
    if (!(await this.ownsCase(ownerId, caseId))) return;
    await this.prisma.approval.create({
      data: {
        id: approval.id,
        caseId,
        action: approval.action,
        payloadHash: approval.payloadHash,
        decision: approval.decision,
        note: approval.note ?? null,
        decidedAt: new Date(approval.decidedAt),
      },
    });
  }

  async recordEvidence(
    ownerId: string,
    caseId: string,
    item: EvidenceItem,
    storageKey: string,
    metadataStripped: boolean,
  ): Promise<void> {
    if (!(await this.ownsCase(ownerId, caseId))) return;
    await this.prisma.evidence.create({
      data: {
        id: item.id,
        caseId,
        kind: item.kind,
        fileName: item.fileName,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        storageKey,
        consent: item.consent,
        retentionExpiresAt: item.retentionExpiresAt ? new Date(item.retentionExpiresAt) : null,
        metadataStripped,
        createdAt: new Date(item.createdAt),
      },
    });
  }

  /* Runs */
  async createRun(ownerId: string, caseId: string, info: RunInfo): Promise<string> {
    if (!(await this.ownsCase(ownerId, caseId))) throw new Error("Case not found for run.");
    const row = await this.prisma.agentRun.create({
      data: {
        caseId,
        planner: info.planner,
        model: info.model,
        status: "running",
      },
    });
    return row.id;
  }

  async finishRun(runId: string, info: RunFinishInfo): Promise<void> {
    await this.prisma.agentRun.update({
      where: { id: runId },
      data: {
        status: info.status,
        stepCount: info.stepCount,
        plannerCalls: info.plannerCalls,
        toolCalls: info.toolCalls,
        errorCode: info.errorCode ?? null,
        finishedAt: new Date(),
      },
    });
  }

  /* Review queue */
  async createReviewItem(input: NewReviewItemInput): Promise<ReviewItem> {
    const row = await this.prisma.reviewItem.create({
      data: {
        caseId: input.caseId,
        source: input.source,
        inputText: input.inputText.slice(0, 400),
        predictedLabel: input.predictedLabel,
        confidence: input.confidence,
        modelVersion: input.modelVersion,
      },
    });
    return mapReview(row);
  }

  async listReviewItems(): Promise<ReviewItem[]> {
    const rows = await this.prisma.reviewItem.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    return rows.map(mapReview);
  }

  async getReviewItem(id: string): Promise<ReviewItem | null> {
    const row = await this.prisma.reviewItem.findUnique({ where: { id } });
    return row ? mapReview(row) : null;
  }

  async updateReviewItem(id: string, patch: ReviewUpdate): Promise<ReviewItem | null> {
    const existing = await this.prisma.reviewItem.findUnique({ where: { id } });
    if (!existing) return null;
    const row = await this.prisma.reviewItem.update({
      where: { id },
      data: {
        status: patch.status,
        correctedLabel: patch.correctedLabel,
        reviewerNote: patch.reviewerNote,
        reviewedAt: new Date(patch.reviewedAt),
      },
    });
    return mapReview(row);
  }

  /* Audit */
  async recordAudit(input: AuditInput): Promise<void> {
    await this.prisma.auditEvent.create({
      data: {
        actorRef: input.actorRef,
        action: input.action,
        targetType: input.targetType,
        targetRef: input.targetRef ?? null,
        metadata: input.metadata ? json(input.metadata) : undefined,
      },
    });
  }

  async deleteAllUserData(userId: string): Promise<{ casesDeleted: number }> {
    return this.prisma.$transaction(async (tx) => {
      // Case child rows (events, evidence metadata, runs, approvals, consents) cascade on delete.
      const deletedCases = await tx.case.deleteMany({ where: { ownerId: userId } });
      await tx.user.deleteMany({ where: { id: userId } });
      return { casesDeleted: deletedCases.count };
    });
  }
}
