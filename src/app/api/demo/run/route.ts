import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth";
import { demoRunInputSchema, runDemoTurn } from "@/server/demo";
import { handleRouteError, ndjsonStream, parseJsonBody } from "@/server/http";

export const dynamic = "force-dynamic";

/** The sealed demo token is carried in the request/response body, not in cookies. */
const MAX_DEMO_BODY_BYTES = 300_000;

/**
 * POST /api/demo/run — stateless reference-demo turn. Streams NDJSON events
 * plus a final `state` line containing a sealed `demoToken` for the next turn.
 * It never writes to the case store and never calls an external service.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "demo:run", limit: 90, windowMs: 60_000 },
      ipRate: { scope: "demo:run:ip", limit: 180, windowMs: 60_000 },
    });
    const input = await parseJsonBody(request, demoRunInputSchema, MAX_DEMO_BODY_BYTES);
    return ndjsonStream((send) => runDemoTurn(input, { sid: ctx.sid, config: ctx.config }, send));
  } catch (error) {
    return handleRouteError(error);
  }
}
