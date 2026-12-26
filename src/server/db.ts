import { assertProductionSafety, getConfig, type AppConfig } from "./config";
import type { CaseStore } from "./store";
import { MemoryCaseStore } from "./store-memory";

interface StoreHolder {
  key: string;
  store: CaseStore;
}

const globalRef = globalThis as unknown as { __fixsolutionStore?: StoreHolder };

/**
 * Returns the process-wide store for the selected mode. Production defaults to
 * PostgreSQL through Prisma; the memory adapter is only used when explicitly
 * selected (and in production only with ALLOW_EPHEMERAL_STORAGE=true).
 */
export async function getStore(config: AppConfig = getConfig()): Promise<CaseStore> {
  const key = config.storageMode === "postgres" ? `postgres:${config.databaseUrl ?? ""}` : "memory";
  if (globalRef.__fixsolutionStore?.key === key) return globalRef.__fixsolutionStore.store;

  assertProductionSafety(config);

  if (config.storageMode === "memory") {
    const store = new MemoryCaseStore();
    globalRef.__fixsolutionStore = { key, store };
    return store;
  }

  if (!config.databaseUrl) {
    throw new Error("DATABASE_URL is required when STORAGE_MODE=postgres.");
  }
  const { PrismaCaseStore } = await import("./store-prisma");
  const store = await PrismaCaseStore.connect(config.databaseUrl);
  globalRef.__fixsolutionStore = { key, store };
  return store;
}

/** Test helper: drop the cached store so the next call constructs a fresh adapter. */
export function resetStoreForTests(): void {
  delete globalRef.__fixsolutionStore;
}
