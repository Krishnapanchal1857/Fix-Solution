"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, KeyRound, LoaderCircle, Mail, ShieldCheck } from "lucide-react";
import { SiteNav } from "@/components/SiteNav";
import { apiFetch, ApiError } from "@/lib/client";

function messageOf(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 400 && /token/i.test(error.message)) return "This reset link is invalid or has expired. Request a new one from the sign-in dialog.";
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return "Something went wrong. Please try again.";
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <SiteNav />
      <main className="mx-auto w-full max-w-[620px] px-4 pb-28 pt-10 sm:px-6 md:pb-16 lg:pt-16">{children}</main>
    </div>
  );
}

/** /reset-password/[token] — completes a Better Auth password reset from an emailed link. */
export function ResetPasswordForm({ token }: { token: string }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 10) {
      setError("Choose a password with at least 10 characters.");
      return;
    }
    if (password !== confirm) {
      setError("The two passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await apiFetch("/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ newPassword: password, token }),
      });
      setDone(true);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <section className="panel reveal p-6 sm:p-8" aria-labelledby="reset-heading">
        {done ? (
          <>
            <CheckCircle2 aria-hidden size={28} className="text-teal" />
            <h1 id="reset-heading" className="display mt-3 mb-0 text-[34px] leading-tight text-ink">
              Password updated
            </h1>
            <p className="mt-2 mb-0 text-[14px] leading-relaxed text-soft">
              Your new password is active and other sessions were signed out. Sign in with the new password to continue; cases already in this browser remain in your
              guest session until you sign in.
            </p>
            <Link href="/workspace" className="btn btn-primary mt-5">
              Continue to workspace <ArrowRight aria-hidden size={15} />
            </Link>
          </>
        ) : (
          <>
            <span className="eyebrow">Account recovery</span>
            <h1 id="reset-heading" className="display mt-1.5 mb-0 text-[34px] leading-tight text-ink">
              Choose a new password
            </h1>
            <p className="mt-2 mb-5 text-[13.5px] leading-relaxed text-soft">
              This single-use link came from a FixSolution email. Pick a password with at least 10 characters; a passphrase of a few unrelated words works well.
            </p>
            <form onSubmit={submit} className="space-y-3.5" noValidate>
              <div>
                <label htmlFor="reset-password" className="eyebrow mb-1 block">
                  New password
                </label>
                <input
                  id="reset-password"
                  type="password"
                  className="field"
                  autoComplete="new-password"
                  value={password}
                  disabled={busy}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="reset-confirm" className="eyebrow mb-1 block">
                  Confirm new password
                </label>
                <input
                  id="reset-confirm"
                  type="password"
                  className="field"
                  autoComplete="new-password"
                  value={confirm}
                  disabled={busy}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </div>
              {error && (
                <div role="alert" className="rounded-xl border border-amber/50 bg-[var(--amber-soft)] px-3.5 py-2.5 text-[13px] leading-relaxed text-soft">
                  {error}
                </div>
              )}
              <button type="submit" className="btn btn-primary btn-lg" disabled={busy} data-testid="reset-submit">
                {busy ? <LoaderCircle aria-hidden size={17} className="animate-spin" /> : <KeyRound aria-hidden size={16} />}
                {busy ? "Saving…" : "Set new password"}
              </button>
            </form>
            <p className="mt-4 mb-0 text-[12.5px] leading-relaxed text-muted">
              Link expired? Open the workspace and choose <strong>Sign in → Forgot password?</strong> to request a fresh one.
            </p>
          </>
        )}
      </section>
    </Shell>
  );
}

/** /reset-password — request a fresh reset link. */
export function RequestResetForm() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const clean = email.trim().toLowerCase();
    if (!clean.includes("@")) {
      setError("Enter the email address on your account.");
      return;
    }
    setBusy(true);
    try {
      await apiFetch("/api/auth/request-password-reset", {
        method: "POST",
        body: JSON.stringify({ email: clean, redirectTo: "/reset-password" }),
      });
      setSent(true);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <section className="panel reveal p-6 sm:p-8" aria-labelledby="forgot-heading">
        <span className="eyebrow">Account recovery</span>
        <h1 id="forgot-heading" className="display mt-1.5 mb-0 text-[34px] leading-tight text-ink">
          Reset your password
        </h1>
        {sent ? (
          <>
            <p className="mt-3 mb-0 text-[14px] leading-relaxed text-soft">
              If an account exists for <strong className="font-semibold text-ink">{email.trim()}</strong>, a reset link is on its way. The link is single-use and expires
              shortly. Check spam if it does not arrive within a few minutes.
            </p>
            <Link href="/workspace" className="btn mt-5">
              Back to workspace
            </Link>
          </>
        ) : (
          <>
            <p className="mt-2 mb-5 text-[13.5px] leading-relaxed text-soft">
              Enter the email address on your account and we will send a single-use reset link. If this development server uses the console email outbox, the captured
              link appears in the sign-in dialog under “Show development outbox”.
            </p>
            <form onSubmit={submit} className="space-y-3.5" noValidate>
              <div>
                <label htmlFor="forgot-email" className="eyebrow mb-1 block">
                  Email
                </label>
                <input
                  id="forgot-email"
                  type="email"
                  className="field"
                  autoComplete="email"
                  value={email}
                  disabled={busy}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              {error && (
                <div role="alert" className="rounded-xl border border-amber/50 bg-[var(--amber-soft)] px-3.5 py-2.5 text-[13px] leading-relaxed text-soft">
                  {error}
                </div>
              )}
              <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
                {busy ? <LoaderCircle aria-hidden size={17} className="animate-spin" /> : <Mail aria-hidden size={16} />}
                {busy ? "Sending…" : "Send reset link"}
              </button>
            </form>
            <p className="mt-4 mb-0 flex items-start gap-1.5 text-[12px] leading-relaxed text-muted">
              <ShieldCheck aria-hidden size={13} className="mt-0.5 shrink-0 text-teal" />
              Reset links expire quickly and can be used once. We never include passwords in email.
            </p>
          </>
        )}
      </section>
    </Shell>
  );
}
