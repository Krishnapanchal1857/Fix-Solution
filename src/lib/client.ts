import type { AgentEvent, CaseState } from "@/domain/schemas";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function errorFromResponse(response: Response): Promise<ApiError> {
  let message = `The request failed (HTTP ${response.status}).`;
  let code: string | undefined;
  try {
    const data = (await response.json()) as { error?: string; code?: string };
    if (data && typeof data.error === "string" && data.error.length > 0) message = data.error;
    if (data && typeof data.code === "string") code = data.code;
  } catch {
    /* non-JSON error body */
  }
  return new ApiError(message, response.status, code);
}

/** JSON fetch helper for same-origin API routes. Throws ApiError with the server message. */
export async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers ?? {});
  const isForm = typeof FormData !== "undefined" && init.body instanceof FormData;
  if (init.body && !isForm && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(url, { credentials: "same-origin", ...init, headers });
  } catch {
    throw new ApiError("Network error: the server could not be reached. Check your connection and try again.", 0, "network_error");
  }
  if (!response.ok) throw await errorFromResponse(response);
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError("The server returned an unreadable response.", response.status, "bad_response");
  }
}

export interface StreamStateLine {
  type: "state";
  state: CaseState;
  outcome: string;
  planner: string;
  demoToken?: string;
  demoBanner?: string;
  notRunReason?: string;
}

export interface StreamEventLine {
  type: "event";
  event: AgentEvent;
}

export interface StreamErrorLine {
  type: "error";
  code?: string;
  message: string;
}

export type StreamLine = StreamStateLine | StreamEventLine | StreamErrorLine;

export interface StreamHandlers {
  onEvent?: (event: AgentEvent) => void;
  onState?: (line: StreamStateLine) => void;
  onError?: (line: StreamErrorLine) => void;
}

/**
 * Reads an NDJSON response (`event`, `state` and `error` lines) until the
 * stream closes. Network or HTTP failures throw ApiError so callers can show
 * an actionable inline message.
 */
export async function consumeNdjson(response: Response, handlers: StreamHandlers): Promise<void> {
  if (!response.ok) throw await errorFromResponse(response);
  const reader = response.body?.getReader();
  if (!reader) throw new ApiError("This browser could not read the streamed response.", 0, "no_stream");
  const decoder = new TextDecoder();
  let buffer = "";

  const handleLine = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    let parsed: StreamLine;
    try {
      parsed = JSON.parse(trimmed) as StreamLine;
    } catch {
      return;
    }
    if (parsed.type === "event") handlers.onEvent?.(parsed.event);
    else if (parsed.type === "state") handlers.onState?.(parsed);
    else if (parsed.type === "error") handlers.onError?.(parsed);
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        handleLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) handleLine(buffer);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* already released */
    }
  }
}

/** Merge events by seq, keeping the log ordered and free of duplicates. */
export function mergeEvents(existing: AgentEvent[], incoming: AgentEvent[]): AgentEvent[] {
  if (incoming.length === 0) return existing;
  const bySeq = new Map<number, AgentEvent>();
  for (const event of existing) bySeq.set(event.seq, event);
  for (const event of incoming) bySeq.set(event.seq, event);
  return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
}
