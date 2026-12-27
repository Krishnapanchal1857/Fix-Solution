import type { NextRequest } from "next/server";
import { getAuth } from "@/server/auth-better";

export const dynamic = "force-dynamic";

/**
 * Better Auth catch-all: /api/auth/sign-up/email, /sign-in/email, /sign-out,
 * /verify-email, /sign-in/magic-link, /request-password-reset, /reset-password,
 * /change-password, /list-sessions, /revoke-session, /revoke-other-sessions, etc.
 */
async function handler(request: NextRequest): Promise<Response> {
  return getAuth().handler(request);
}

export { handler as GET, handler as POST };
