import type { NextRequest } from "next/server";
import { phoneStartSchema } from "@/domain/schemas";
import { requireAuth } from "@/server/auth";
import { handleRouteError, jsonOk, parseJsonBody } from "@/server/http";
import { startPhoneVerification } from "@/server/otp";

export const dynamic = "force-dynamic";

/** POST /api/session/phone/start — development-only mock OTP. Never sends a real SMS. */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "phone:start", limit: 6, windowMs: 10 * 60_000 },
      ipRate: { scope: "phone:start:ip", limit: 40, windowMs: 10 * 60_000 },
    });
    const input = await parseJsonBody(request, phoneStartSchema);
    const result = await startPhoneVerification(ctx.sid, input.phone, ctx.config);
    return jsonOk(result);
  } catch (error) {
    return handleRouteError(error);
  }
}
