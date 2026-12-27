import path from "node:path";
import { z } from "zod";
import { DEFAULT_THRESHOLDS } from "@/domain/constants";

const boolFromEnv = (defaultValue: boolean) =>
  z.preprocess((value) => {
    if (value === undefined || value === "") return defaultValue;
    if (typeof value === "boolean") return value;
    return value === "true" || value === "1";
  }, z.boolean());

const optionalString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().optional(),
);

function emailList(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0 && item.includes("@"));
}

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_ORIGIN: z.string().url().default("http://localhost:3000"),
  STORAGE_MODE: z.enum(["postgres", "memory"]).optional(),
  ALLOW_EPHEMERAL_STORAGE: boolFromEnv(false),
  DATABASE_URL: optionalString,
  // Direct (non-pooled) connection used by Prisma Migrate. Optional locally.
  DIRECT_URL: optionalString,
  EVIDENCE_DIR: z.string().default("var/evidence"),
  EVIDENCE_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
  CASE_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
  SAFETY_CASE_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(7),
  SESSION_SECRET: optionalString,
  REVIEWER_TOKEN: optionalString,
  GEMINI_API_KEY: optionalString,
  AGENT_PLANNER_MODE: z.enum(["local", "gemini"]).default("local"),
  GEMINI_PLANNER_MODEL: z.string().default("gemini-2.5-flash"),
  GEMINI_PERCEPTION_MODEL: z.string().default("gemini-2.5-flash"),
  AI_PERCEPTION_ENABLED: boolFromEnv(false),
  CLASSIFIER_CONFIDENCE_THRESHOLD: z.coerce.number().min(0).max(1).default(DEFAULT_THRESHOLDS.classifierConfidence),
  OCR_FIELD_CONFIDENCE_THRESHOLD: z.coerce.number().min(0).max(1).default(DEFAULT_THRESHOLDS.ocrFieldConfidence),
  AGENT_MAX_STEPS: z.coerce.number().int().min(4).max(60).default(20),
  AGENT_MAX_LLM_CALLS: z.coerce.number().int().min(1).max(40).default(12),
  SMS_PROVIDER: z.enum(["disabled", "mock"]).default("disabled"),

  // ── Accounts (Better Auth) ────────────────────────────────────────────────
  BETTER_AUTH_SECRET: optionalString,
  BETTER_AUTH_URL: optionalString,
  AUTH_REQUIRE_EMAIL_VERIFICATION: boolFromEnv(false),
  // Comma-separated emails granted reviewer/admin roles at account creation.
  REVIEWER_EMAILS: z.string().optional(),
  ADMIN_EMAILS: z.string().optional(),

  // ── Transactional email (verification, magic link, password reset) ───────
  // console = non-production development outbox; smtp = real delivery.
  EMAIL_PROVIDER: z.enum(["console", "smtp"]).optional(),
  EMAIL_FROM: z.string().default("FixSolution <no-reply@fixsolution.local>"),
  SMTP_HOST: optionalString,
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: boolFromEnv(false),
  SMTP_USER: optionalString,
  SMTP_PASSWORD: optionalString,
});

export type AppRole = "user" | "reviewer" | "admin";

export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  isProduction: boolean;
  appOrigin: string;
  storageMode: "postgres" | "memory";
  allowEphemeralStorage: boolean;
  databaseUrl?: string;
  directUrl?: string;
  evidenceDir: string;
  evidenceRetentionDays: number;
  caseRetentionDays: number;
  safetyCaseRetentionDays: number;
  sessionSecret: string;
  sessionSecretIsFallback: boolean;
  reviewerToken?: string;
  geminiApiKey?: string;
  plannerMode: "local" | "gemini";
  plannerModel: string;
  perceptionModel: string;
  aiPerceptionEnabled: boolean;
  thresholds: {
    classifierConfidence: number;
    ocrFieldConfidence: number;
    legalRetrievalMinScore: number;
  };
  maxAgentSteps: number;
  maxPlannerCalls: number;
  smsProvider: "disabled" | "mock";
  betterAuthSecret: string;
  betterAuthSecretIsFallback: boolean;
  betterAuthUrl: string;
  requireEmailVerification: boolean;
  adminEmails: string[];
  reviewerEmails: string[];
  emailProvider: "console" | "smtp";
  emailFrom: string;
  smtp: {
    host?: string;
    port: number;
    secure: boolean;
    user?: string;
    password?: string;
  };
}

const DEV_FALLBACK_SECRET = "fixsolution-development-only-secret-do-not-use-in-production";

export function getConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = rawEnvSchema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${detail}`);
  }
  const e = parsed.data;
  const isProduction = e.NODE_ENV === "production";
  const storageMode = e.STORAGE_MODE ?? (isProduction ? "postgres" : "memory");
  const sessionSecretIsFallback = !e.SESSION_SECRET;
  const sessionSecret = e.SESSION_SECRET || DEV_FALLBACK_SECRET;
  const betterAuthSecretIsFallback = !e.BETTER_AUTH_SECRET;
  // In non-production the auth secret falls back to a value derived from the
  // session secret; production refuses to start without an explicit secret.
  const betterAuthSecret = e.BETTER_AUTH_SECRET || `fallback:${sessionSecret}`;
  const emailProvider = e.EMAIL_PROVIDER ?? (isProduction ? "smtp" : "console");
  const appOrigin = e.APP_ORIGIN.replace(/\/$/, "");

  return {
    nodeEnv: e.NODE_ENV,
    isProduction,
    appOrigin,
    storageMode,
    allowEphemeralStorage: e.ALLOW_EPHEMERAL_STORAGE,
    databaseUrl: e.DATABASE_URL,
    directUrl: e.DIRECT_URL,
    evidenceDir: path.resolve(/* turbopackIgnore: true */ process.cwd(), e.EVIDENCE_DIR),
    evidenceRetentionDays: e.EVIDENCE_RETENTION_DAYS,
    caseRetentionDays: e.CASE_RETENTION_DAYS,
    safetyCaseRetentionDays: e.SAFETY_CASE_RETENTION_DAYS,
    sessionSecret,
    sessionSecretIsFallback,
    reviewerToken: e.REVIEWER_TOKEN || undefined,
    geminiApiKey: e.GEMINI_API_KEY || undefined,
    plannerMode: e.AGENT_PLANNER_MODE,
    plannerModel: e.GEMINI_PLANNER_MODEL,
    perceptionModel: e.GEMINI_PERCEPTION_MODEL,
    aiPerceptionEnabled: e.AI_PERCEPTION_ENABLED,
    thresholds: {
      classifierConfidence: e.CLASSIFIER_CONFIDENCE_THRESHOLD,
      ocrFieldConfidence: e.OCR_FIELD_CONFIDENCE_THRESHOLD,
      legalRetrievalMinScore: DEFAULT_THRESHOLDS.legalRetrievalMinScore,
    },
    maxAgentSteps: e.AGENT_MAX_STEPS,
    maxPlannerCalls: e.AGENT_MAX_LLM_CALLS,
    smsProvider: e.SMS_PROVIDER,
    betterAuthSecret,
    betterAuthSecretIsFallback,
    betterAuthUrl: (e.BETTER_AUTH_URL || appOrigin).replace(/\/$/, ""),
    requireEmailVerification: e.AUTH_REQUIRE_EMAIL_VERIFICATION,
    adminEmails: emailList(e.ADMIN_EMAILS),
    reviewerEmails: emailList(e.REVIEWER_EMAILS),
    emailProvider,
    emailFrom: e.EMAIL_FROM,
    smtp: {
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      secure: e.SMTP_SECURE || e.SMTP_PORT === 465,
      user: e.SMTP_USER,
      password: e.SMTP_PASSWORD,
    },
  };
}

/** Role granted to a new account based on operator-managed email allowlists. */
export function roleForEmail(config: AppConfig, email: string): AppRole {
  const normalized = email.trim().toLowerCase();
  if (config.adminEmails.includes(normalized)) return "admin";
  if (config.reviewerEmails.includes(normalized)) return "reviewer";
  return "user";
}

/** Throws when a production deployment is missing required secrets or a real store. */
export function assertProductionSafety(config: AppConfig): void {
  if (!config.isProduction) return;
  if (config.sessionSecretIsFallback || config.sessionSecret.length < 32) {
    throw new Error("SESSION_SECRET must be set to at least 32 characters in production.");
  }
  if (config.betterAuthSecretIsFallback || config.betterAuthSecret.length < 32) {
    throw new Error("BETTER_AUTH_SECRET must be set to at least 32 characters in production.");
  }
  if (config.emailProvider === "console") {
    throw new Error("EMAIL_PROVIDER=console is a non-production development outbox; use smtp in production.");
  }
  if (config.storageMode === "postgres" && !config.databaseUrl) {
    throw new Error("DATABASE_URL is required when STORAGE_MODE=postgres.");
  }
  if (config.storageMode === "memory" && !config.allowEphemeralStorage) {
    throw new Error(
      "STORAGE_MODE=memory in production requires ALLOW_EPHEMERAL_STORAGE=true (development/testing only).",
    );
  }
}

export function plannerAvailable(config: AppConfig): boolean {
  return config.plannerMode === "gemini" && Boolean(config.geminiApiKey);
}

export function perceptionAvailable(config: AppConfig): boolean {
  return config.aiPerceptionEnabled && Boolean(config.geminiApiKey);
}
