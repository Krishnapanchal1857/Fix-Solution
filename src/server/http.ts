import { NextResponse } from "next/server";
import type { ZodType } from "zod";

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const NO_STORE = { "Cache-Control": "no-store" };

export function jsonOk<T>(data: T, init?: { status?: number }): NextResponse {
  return NextResponse.json(data, { status: init?.status ?? 200, headers: NO_STORE });
}

export function errorResponse(status: number, error: string, extra?: Record<string, unknown>): NextResponse {
  return NextResponse.json({ error, ...(extra ?? {}) }, { status, headers: NO_STORE });
}

export function handleRouteError(error: unknown): NextResponse {
  if (error instanceof HttpError) {
    return errorResponse(error.status, error.message, error.code ? { code: error.code } : undefined);
  }
  // Never echo raw error details (may contain user data or connection strings).
  if (process.env.NODE_ENV !== "production") {
    console.error("[fixsolution] unhandled route error:", error);
  } else {
    console.error("[fixsolution] unhandled route error:", error instanceof Error ? error.name : "unknown");
  }
  return errorResponse(500, "Something went wrong on the server. No changes were saved.");
}

export async function parseJsonBody<T>(request: Request, schema: ZodType<T>, maxBytes = 65536): Promise<T> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new HttpError(413, "Request body is too large.");
  }
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new HttpError(413, "Request body is too large.");
  }
  if (!text.trim()) throw new HttpError(400, "A JSON request body is required.");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
      .slice(0, 4)
      .join("; ");
    throw new HttpError(400, `Invalid input — ${detail}`);
  }
  return parsed.data;
}

export type NdjsonSend = (line: Record<string, unknown>) => void;

/**
 * Starts an NDJSON stream. Validation, authentication and request parsing must
 * already have succeeded before calling this; failures inside the producer are
 * sent as an NDJSON error line so the client can recover cleanly.
 */
export function ndjsonStream(producer: (send: NdjsonSend) => Promise<void>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send: NdjsonSend = (line) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        } catch {
          closed = true;
        }
      };
      try {
        await producer(send);
      } catch (error) {
        if (error instanceof HttpError) {
          send({ type: "error", code: error.code ?? "request_failed", message: error.message });
        } else {
          console.error("[fixsolution] stream error:", error instanceof Error ? error.name : "unknown");
          send({
            type: "error",
            code: "stream_failed",
            message: "The run could not be completed. Your last saved state is unchanged. Please try again.",
          });
        }
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
