import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AppConfig } from "./config";

export interface EvidenceStorage {
  readonly kind: "local";
  /** Persist bytes under a private key and return the storage key. */
  put(caseId: string, evidenceId: string, bytes: Uint8Array): Promise<string>;
  get(storageKey: string): Promise<Uint8Array | null>;
  delete(storageKey: string): Promise<void>;
  deleteCase(caseId: string): Promise<void>;
}

const SEGMENT = /^[a-zA-Z0-9_-]{3,80}$/;

function safeSegment(value: string): string {
  if (!SEGMENT.test(value)) throw new Error("Invalid storage key segment.");
  return value;
}

/**
 * Private local-disk adapter (MVP). Files live outside the public web root and
 * are only served through an ownership-checked route. Production should mount
 * this directory persistently or replace this adapter with object storage.
 */
export class LocalEvidenceStorage implements EvidenceStorage {
  readonly kind = "local" as const;

  constructor(private readonly rootDir: string) {}

  private resolveKey(storageKey: string): string {
    const parts = storageKey.split("/");
    if (parts.length !== 2) throw new Error("Invalid storage key.");
    const [caseId, evidenceId] = parts;
    if (!caseId || !evidenceId) throw new Error("Invalid storage key.");
    return path.join(this.rootDir, safeSegment(caseId), safeSegment(evidenceId));
  }

  async put(caseId: string, evidenceId: string, bytes: Uint8Array): Promise<string> {
    const dir = path.join(this.rootDir, safeSegment(caseId));
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const target = this.resolveKey(`${caseId}/${evidenceId}`);
    await writeFile(target, bytes, { mode: 0o600 });
    return `${caseId}/${evidenceId}`;
  }

  async get(storageKey: string): Promise<Uint8Array | null> {
    try {
      const target = this.resolveKey(storageKey);
      const buffer = await readFile(target);
      return new Uint8Array(buffer);
    } catch (error) {
      if (typeof error === "object" && error !== null && (error as { code?: string }).code === "ENOENT") {
        return null;
      }
      throw error;
    }
  }

  async delete(storageKey: string): Promise<void> {
    try {
      await rm(this.resolveKey(storageKey), { force: true });
    } catch {
      /* already gone */
    }
  }

  async deleteCase(caseId: string): Promise<void> {
    try {
      await rm(path.join(this.rootDir, safeSegment(caseId)), { recursive: true, force: true });
    } catch {
      /* already gone */
    }
  }
}

export function getEvidenceStorage(config: AppConfig): EvidenceStorage {
  return new LocalEvidenceStorage(config.evidenceDir);
}

export function storageKeyFor(caseId: string, evidenceId: string): string {
  return `${caseId}/${evidenceId}`;
}
