import { createHash } from "node:crypto";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { magicLink } from "better-auth/plugins";
import { getConfig, roleForEmail, type AppConfig } from "./config";
import { sendEmail } from "./email";
import { getPrisma } from "./prisma";

/** Derives a stable 64-hex secret for Better Auth from the configured secret. */
function authSecret(config: AppConfig): string {
  return createHash("sha256").update(`fixsolution-better-auth:${config.betterAuthSecret}`).digest("hex");
}

function ipHash(ip: string | null | undefined, config: AppConfig): string | null {
  if (!ip) return null;
  return createHash("sha256").update(`login-ip:${ip}:${config.sessionSecret}`).digest("hex").slice(0, 16);
}

function shortAgent(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null;
  return userAgent.replace(/[\r\n\t]/g, " ").slice(0, 120);
}

function buildAuth() {
  const config = getConfig();
  const prisma = getPrisma();

  return betterAuth({
    appName: "FixSolution",
    secret: authSecret(config),
    baseURL: config.betterAuthUrl,
    trustedOrigins: Array.from(new Set([config.appOrigin, config.betterAuthUrl])),
    database: prismaAdapter(prisma, { provider: "postgresql" }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      requireEmailVerification: config.requireEmailVerification,
      sendResetPassword: async ({ user, url }) => {
        await sendEmail(config, {
          to: user.email,
          kind: "password_reset",
          subject: "Reset your FixSolution password",
          text: "Use this single-use link to choose a new FixSolution password. It expires shortly. If you did not ask for a reset, you can ignore this email — your password stays unchanged.",
          url,
        });
      },
      onPasswordReset: async ({ user }) => {
        await prisma.auditEvent
          .create({
            data: {
              actorRef: user.id,
              action: "auth.password_reset",
              targetType: "user",
              targetRef: user.id,
            },
          })
          .catch(() => undefined);
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60,
      sendVerificationEmail: async ({ user, url }) => {
        await sendEmail(config, {
          to: user.email,
          kind: "email_verification",
          subject: "Verify your FixSolution email",
          text: "Confirm this email address for your FixSolution account. The link is valid for one hour. If you did not create an account, ignore this email.",
          url,
        });
      },
    },
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "user",
          input: false,
        },
        preferredLanguage: {
          type: "string",
          required: false,
          defaultValue: "en",
          input: false,
        },
      },
      deleteUser: { enabled: true },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 120,
      customRules: {
        "/sign-in/email": { window: 60, max: 12 },
        "/sign-up/email": { window: 60, max: 8 },
        "/sign-in/magic-link": { window: 60, max: 6 },
        "/request-password-reset": { window: 300, max: 6 },
        "/send-verification-email": { window: 300, max: 6 },
      },
    },
    advanced: { useSecureCookies: config.isProduction },
    plugins: [
      magicLink({
        expiresIn: 60 * 10,
        disableSignUp: true,
        sendMagicLink: async ({ email, url }) => {
          await sendEmail(config, {
            to: email,
            kind: "magic_link",
            subject: "Your FixSolution sign-in link",
            text: "Use this single-use link to sign in to your existing FixSolution account. It expires in 10 minutes. If you did not request it, ignore this email.",
            url,
          });
        },
      }),
      nextCookies(),
    ],
    databaseHooks: {
      user: {
        create: {
          before: async (user) => ({
            data: {
              ...user,
              role: roleForEmail(config, user.email),
              preferredLanguage: "en",
            },
          }),
        },
        after: async (user: { id: string; email: string }) => {
          await prisma.auditEvent
            .create({
              data: {
                actorRef: user.id,
                action: "auth.account_created",
                targetType: "user",
                targetRef: user.id,
                metadata: { role: roleForEmail(config, user.email) },
              },
            })
            .catch(() => undefined);
        },
      },
      session: {
        create: {
          after: async (session) => {
            await prisma.auditEvent
              .create({
                data: {
                  actorRef: session.userId,
                  action: "auth.login",
                  targetType: "session",
                  metadata: {
                    userAgent: shortAgent((session as { userAgent?: string | null }).userAgent),
                    ipHash: ipHash((session as { ipAddress?: string | null }).ipAddress, config),
                  },
                },
              })
              .catch(() => undefined);
          },
        },
      },
    },
  });
}

export type FixSolutionAuth = ReturnType<typeof buildAuth>;

const globalRef = globalThis as unknown as {
  __fixsolutionAuth?: { key: string; auth: FixSolutionAuth };
};

/** Lazily builds (and reuses) the Better Auth instance for account flows. */
export function getAuth(): FixSolutionAuth {
  const config = getConfig();
  const key = `${config.betterAuthUrl}|${config.betterAuthSecret.slice(0, 12)}|${config.isProduction}`;
  if (globalRef.__fixsolutionAuth?.key !== key) {
    globalRef.__fixsolutionAuth = { key, auth: buildAuth() };
  }
  return globalRef.__fixsolutionAuth.auth;
}

/** True when the request carries a Better Auth session cookie worth resolving. */
export function hasAuthCookie(request: Pick<Request, "headers">): boolean {
  const cookie = request.headers.get("cookie");
  if (!cookie) return false;
  return cookie.split(";").some((part) => part.trim().startsWith("better-auth.session_token=") || part.trim().startsWith("__Secure-better-auth.session_token="));
}

export interface AccountSession {
  userId: string;
  email: string;
  name: string;
  emailVerified: boolean;
  role: string;
  sessionId: string;
}

/**
 * Resolves the Better Auth session for a request (server-side only). Returns
 * null when there is no valid account session.
 */
export async function resolveAccountSession(request: Pick<Request, "headers">): Promise<AccountSession | null> {
  if (!hasAuthCookie(request)) return null;
  try {
    const result = await getAuth().api.getSession({ headers: request.headers });
    if (!result?.user?.id) return null;
    return {
      userId: result.user.id,
      email: result.user.email,
      name: result.user.name,
      emailVerified: Boolean(result.user.emailVerified),
      role: typeof (result.user as { role?: unknown }).role === "string" ? (result.user as { role: string }).role : "user",
      sessionId: result.session.id,
    };
  } catch {
    return null;
  }
}
