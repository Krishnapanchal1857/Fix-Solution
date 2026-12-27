"use client";

/** Broadcast that the signed-in principal changed so listeners can re-fetch /api/session. */
export const SESSION_EVENT = "fs-session-changed";

export function notifySessionChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SESSION_EVENT));
}

export function onSessionChanged(listener: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(SESSION_EVENT, listener);
  return () => window.removeEventListener(SESSION_EVENT, listener);
}
