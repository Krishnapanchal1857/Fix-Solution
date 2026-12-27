import { headers } from "next/headers";
import { hasAuthCookie, resolveAccountSession } from "./auth-better";
import { coerceRole, type AppRole } from "./store";

export interface PageViewer {
  signedIn: boolean;
  email: string | null;
  name: string | null;
  role: AppRole;
  emailVerified: boolean;
}

const ANONYMOUS: PageViewer = {
  signedIn: false,
  email: null,
  name: null,
  role: "user",
  emailVerified: false,
};

/**
 * Resolves the signed-in account for server components (page-level RBAC).
 * Never creates a guest session and never throws for anonymous visitors.
 */
export async function getPageViewer(): Promise<PageViewer> {
  try {
    const incoming = await headers();
    const copy = new Headers();
    incoming.forEach((value, key) => copy.set(key, value));
    if (!hasAuthCookie({ headers: copy })) return { ...ANONYMOUS };
    const account = await resolveAccountSession({ headers: copy });
    if (!account) return { ...ANONYMOUS };
    return {
      signedIn: true,
      email: account.email,
      name: account.name,
      role: coerceRole(account.role),
      emailVerified: account.emailVerified,
    };
  } catch {
    return { ...ANONYMOUS };
  }
}

export function isStaffViewer(viewer: PageViewer): boolean {
  return viewer.role === "reviewer" || viewer.role === "admin";
}
