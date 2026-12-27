import type { CaseRecord, CaseSummary, EvidenceItem, ReviewItem } from "@/domain/schemas";
import type { ConsentHistoryEntry, LoginHistoryEntry, ProfilePreferences } from "@/server/store";

/** Client-side mirrors of server API response shapes. */

export interface PublicUser {
  displayName: string | null;
  email: string | null;
  emailVerified: boolean;
  image: string | null;
  role: "user" | "reviewer" | "admin";
  preferredLanguage: string;
  isGuest: boolean;
  phoneVerified: boolean;
  phoneMasked: string | null;
  createdAt: string;
}

export interface SessionAuthInfo {
  kind: "account" | "guest";
  role: "user" | "reviewer" | "admin";
  canClaimGuest: boolean;
  requireEmailVerification: boolean;
  emailProvider: "console" | "smtp";
  devOutbox: boolean;
  accountDeletionRequiresPassword: boolean;
}

export interface SessionCapabilities {
  storageMode: string;
  ephemeralStorage: boolean;
  accountsAvailable: boolean;
  phoneVerification: { available: boolean; mode: string; reason: string };
  geminiPlanner: boolean;
  geminiPerception: boolean;
  aiPerceptionEnabled: boolean;
  reviewQueue: boolean;
  geminiKeyConfigured: boolean;
  emailVerification: {
    available: boolean;
    provider: "console" | "smtp";
    devOutbox: boolean;
    requireVerification: boolean;
  };
}

export interface SessionResponse {
  user: PublicUser;
  auth: SessionAuthInfo;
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
  evidence: EvidenceItem;
}

export interface EvidenceLinkResponse {
  url: string;
  expiresAt: string;
  ttlSeconds: number;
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
  reviewer?: { actorRef: string; role: string };
}

export interface ReviewDecisionResponse {
  item: ReviewItem;
  notice: string;
}

export interface ProfileBundleResponse {
  user: PublicUser;
  preferences: ProfilePreferences;
  consentHistory: ConsentHistoryEntry[];
  loginHistory: LoginHistoryEntry[];
  noticeVersion: string;
}

export interface ProfileUpdateResponse extends ProfileBundleResponse {
  recordedConsents?: string[];
}

export interface AccountSessionsResponse {
  sessions: Array<{
    id: string;
    current: boolean;
    createdAt: string;
    expiresAt: string;
    userAgent: string | null;
  }>;
}

export interface DevOutboxMessage {
  id: string;
  to: string;
  subject: string;
  text: string;
  url?: string;
  kind: "email_verification" | "password_reset" | "magic_link" | "account_notice";
  sentAt: string;
}

export interface DevOutboxResponse {
  mode: string;
  notice: string;
  messages: DevOutboxMessage[];
}
