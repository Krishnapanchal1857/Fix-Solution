import type { CaseRecord, CaseSummary, ReviewItem } from "@/domain/schemas";

/** Client-side mirrors of server API response shapes. */

export interface PublicUser {
  displayName: string | null;
  phoneVerified: boolean;
  phoneMasked: string | null;
  createdAt: string;
}

export interface SessionCapabilities {
  storageMode: string;
  ephemeralStorage: boolean;
  phoneVerification: { available: boolean; mode: string; reason: string };
  geminiPlanner: boolean;
  geminiPerception: boolean;
  aiPerceptionEnabled: boolean;
  reviewQueue: boolean;
  geminiKeyConfigured: boolean;
}

export interface SessionResponse {
  user: PublicUser;
  capabilities: SessionCapabilities;
}

export interface CaseListResponse {
  cases: CaseSummary[];
}

export interface CaseGetResponse {
  case: CaseRecord;
}

export interface CaseCreateResponse {
  case: CaseRecord;
}

export interface EvidenceUploadResponse {
  case: { state: CaseRecord["state"]; events: CaseRecord["events"] };
  evidence: CaseRecord["state"]["evidence"][number];
}

export interface StatusActionResponse {
  case: { state: CaseRecord["state"]; events: CaseRecord["events"] };
  runnable: boolean;
  notRunnableReason?: string;
}

export interface PhoneStartResponse {
  sent: true;
  mock: true;
  masked: string;
  expiresInSeconds: number;
  devCode?: string;
  notice: string;
}

export interface PhoneVerifyResponse {
  user: PublicUser;
  notice: string;
}

export interface ReviewListResponse {
  items: ReviewItem[];
  guidance: string;
}

export interface ReviewDecisionResponse {
  item: ReviewItem;
  notice: string;
}
