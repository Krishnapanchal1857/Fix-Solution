import path from "node:path";
import { z } from "zod";
import { DEFAULT_THRESHOLDS } from "@/domain/constants";

const boolFromEnv = (defaultValue: boolean) =>
  z.preprocess((value) => {
    if (value === undefined || value === "") return defaultValue;
    if (typeof value === "boolean") return value;
    return value === "true" || value === "1";
  }, z.boolean());

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_ORIGIN: z.string().url().default("http://localhost:3000"),
  STORAGE_MODE: z.enum(["postgres", "memory"]).optional(),
  ALLOW_EPHEMERAL_STORAGE: boolFromEnv(false),
  DATABASE_URL: z.string().min(1).optional(),
  EVIDENCE_DIR: z.string().default("var/evidence"),
  EVIDENCE_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
  CASE_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
  SAFETY_CASE_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(7),
  SESSION_SECRET: z.string().optional(),
  REVIEWER_TOKEN: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  AGENT_PLANNER_MODE: z.enum(["local", "gemini"]).default("local"),
  GEMINI_PLANNER_MODEL: z.string().default("gemini-2.5-flash"),
  GEMINI_PERCEPTION_MODEL: z.string().default("gemini-2.5-flash"),
  AI_PERCEPTION_ENABLED: boolFromEnv(false),
  CLASSIFIER_CONFIDENCE_THRESHOLD: z.coerce.number().min(0).max(1).default(DEFAULT_THRESHOLDS.classifierConfidence),
  OCR_FIELD_CONFIDENCE_THRESHOLD: z.coerce.number().min(0).max(1).default(DEFAULT_THRESHOLDS.ocrFieldConfidence),
  AGENT_MAX_STEPS: z.coerce.number().int().min(4).max(60).default(20),
  AGENT_MAX_LLM_CALLS: z.coerce.number().int().min(1).max(40).default(12),
  SMS_PROVIDER: z.enum(["disabled", "mock"]).default("disabled"),
});

export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  isProduction: boolean;
  appOrigin: string;
  storageMode: "postgres" | "memory";
  allowEphemeralStorage: boolean;
  databaseUrl?: string;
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

  return {
    nodeEnv: e.NODE_ENV,
    isProduction,
    appOrigin: e.APP_ORIGIN.replace(/\/$/, ""),
    storageMode,
    allowEphemeralStorage: e.ALLOW_EPHEMERAL_STORAGE,
    databaseUrl: e.DATABASE_URL,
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
  };
}

/** Throws when a production deployment is missing required secrets or a real store. */
export function assertProductionSafety(config: AppConfig): void {
  if (!config.isProduction) return;
  if (config.sessionSecretIsFallback || config.sessionSecret.length < 32) {
    throw new Error("SESSION_SECRET must be set to at least 32 characters in production.");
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
