import type { NextRequest } from "next/server";
import { phoneVerifySchema } from "@/domain/schemas";
import { requireAuth } from "@/server/auth";
import { handleRouteError, jsonOk, parseJsonBody } from "@/server/http";
import { verifyPhoneCode } from "@/server/otp";
import { publicUser } from "@/server/session";

export const dynamic = "force-dynamic";

/** POST /api/session/phone/verify — verifies a code issued by the development mock provider. */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "phone:verify", limit: 12, windowMs: 10 * 60_000 },
    });
    const input = await parseJsonBody(request, phoneVerifySchema);
    const user = await verifyPhoneCode(ctx.sid, input.phone, input.code, ctx.config, ctx.store);
    return jsonOk({
      user: publicUser(user),
      notice: "Phone check only: this confirms control of the number in the development mock and says nothing about identity.",
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
