"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";
import type { PublicUser, SessionResponse } from "@/lib/api-types";
import { onSessionChanged } from "./session-events";

/**
 * One shared client-side session snapshot. Multiple components (site nav,
 * workspace, auth dialogs) read the same request so the guest bootstrap
 * endpoint is never called twice in parallel on first paint.
 */
let cached: SessionResponse | null = null;
let inflight: Promise<SessionResponse> | null = null;
const listeners = new Set<() => void>();
let wired = false;

function emit(): void {
  for (const listener of listeners) listener();
}

function wire(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  onSessionChanged(() => {
    void reloadSession(true).catch(() => undefined);
  });
}

export function getCachedSession(): SessionResponse | null {
  return cached;
}

/** Loads /api/session once (or forces a fresh read after auth changes). */
export function reloadSession(force = false): Promise<SessionResponse> {
  wire();
  if (cached && !force) return Promise.resolve(cached);
  if (!inflight) {
    inflight = apiFetch<SessionResponse>("/api/session")
      .then((res) => {
        cached = res;
        inflight = null;
        emit();
        return res;
      })
      .catch((error: unknown) => {
        inflight = null;
        throw error;
      });
  }
  return inflight;
}

export function setCachedSession(res: SessionResponse): void {
  cached = res;
  emit();
}

export function updateCachedUser(user: PublicUser): void {
  if (!cached) return;
  cached = { ...cached, user };
  emit();
}

export interface SessionSnapshot {
  session: SessionResponse | null;
  loading: boolean;
  error: string | null;
  retry: () => void;
}

export function useSessionData(): SessionSnapshot {
  wire();
  const [snap, setSnap] = useState<{ session: SessionResponse | null; loading: boolean; error: string | null }>(() => ({
    session: cached,
    loading: !cached,
    error: null,
  }));

  useEffect(() => {
    let alive = true;
    const sync = () => {
      if (!alive) return;
      setSnap((prev) => ({
        session: cached,
        loading: inflight !== null && !cached,
        error: cached ? null : prev.error,
      }));
    };
    listeners.add(sync);
    if (!cached) {
      reloadSession().catch((error: unknown) => {
        if (!alive) return;
        setSnap({
          session: null,
          loading: false,
          error: error instanceof Error ? error.message : "The session could not be loaded.",
        });
      });
    }
    return () => {
      alive = false;
      listeners.delete(sync);
    };
  }, []);

  function retry() {
    setSnap({ session: cached, loading: true, error: null });
    reloadSession(true).catch((error: unknown) => {
      setSnap({
        session: null,
        loading: false,
        error: error instanceof Error ? error.message : "The session could not be loaded.",
      });
    });
  }

  return { ...snap, retry };
}
