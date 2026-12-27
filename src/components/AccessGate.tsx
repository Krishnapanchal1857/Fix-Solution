"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Lock, LogIn, ShieldCheck } from "lucide-react";
import { AuthPanel } from "@/components/auth/AuthPanel";
import { SiteNav } from "@/components/SiteNav";

/**
 * Shown on RBAC-gated pages (/evaluation, /review) to visitors who are not
 * signed in with a reviewer or admin account.
 */
export function AccessGate({
  area,
  viewer,
}: {
  area: "evaluation" | "review";
  viewer: { signedIn: boolean; email: string | null; role: string };
}) {
  const router = useRouter();
  const [authOpen, setAuthOpen] = useState(false);
  const title = area === "evaluation" ? "AI evaluation dashboard" : "Human review queue";
  const roleLabel = area === "evaluation" ? "reviewer or admin" : "reviewer or admin";

  return (
    <div className="min-h-screen">
      <a href="#gate-main" className="skip-link">
        Skip to main content
      </a>
      <SiteNav />
      <main id="gate-main" className="mx-auto w-full max-w-[880px] px-4 pb-28 pt-10 sm:px-6 md:pb-16 lg:pt-16">
        <section className="panel reveal relative overflow-hidden p-6 sm:p-9" aria-labelledby="gate-heading">
          <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-[var(--violet-soft)] blur-3xl" aria-hidden />
          <div className="relative">
            <span className="tag tag-violet">
              <Lock aria-hidden size={12} /> Staff area · role-gated
            </span>
            <h1 id="gate-heading" className="display mt-4 mb-0 text-[36px] leading-[1.03] text-ink sm:text-[46px]">
              {title} is for authorized staff
            </h1>
            <p className="mt-3 mb-0 max-w-[62ch] text-[14.5px] leading-relaxed text-soft" data-testid="access-gate">
              This surface is limited to accounts with the <strong className="font-semibold text-ink">{roleLabel}</strong> role. Roles are granted by the operator
              through the <code>REVIEWER_EMAILS</code> / <code>ADMIN_EMAILS</code> server allowlists when an account is created — a normal account cannot promote
              itself.
            </p>

            <div className="mt-5 rounded-2xl border border-line bg-bg/40 px-4 py-3.5 text-[13px] leading-relaxed text-soft">
              {viewer.signedIn ? (
                <>
                  You are signed in as <strong className="font-semibold text-ink">{viewer.email ?? "an account"}</strong> with the{" "}
                  <span className="tag">{viewer.role}</span> role. Ask the operator to add this email to the reviewer or admin allowlist, then create an account
                  or sign in again.
                </>
              ) : (
                <>You are browsing as a guest. Sign in with a reviewer or admin account to open this area. Guests keep full access to the workspace, safety tools and demo.</>
              )}
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              {viewer.signedIn ? (
                <Link href="/workspace" className="btn btn-primary">
                  <ArrowLeft aria-hidden size={15} /> Back to workspace
                </Link>
              ) : (
                <>
                  <button type="button" className="btn btn-primary" onClick={() => setAuthOpen(true)} data-testid="gate-signin">
                    <LogIn aria-hidden size={15} /> Sign in
                  </button>
                  <Link href="/workspace" className="btn">
                    <ArrowLeft aria-hidden size={15} /> Back to workspace
                  </Link>
                </>
              )}
            </div>

            <p className="mt-5 mb-0 flex items-start gap-2 text-[12.5px] leading-relaxed text-muted">
              <ShieldCheck aria-hidden size={14} className="mt-0.5 shrink-0 text-teal" />
              Reviewer decisions are recorded as opinions against uncertain model outputs; they never retrain the model automatically and never change a user’s case.
              API clients can still authenticate with an operator-configured <code>x-reviewer-token</code> header.
            </p>
          </div>
        </section>
      </main>
      {authOpen && (
        <AuthPanel
          initialMode="signin"
          onClose={() => setAuthOpen(false)}
          onAuthed={() => {
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
