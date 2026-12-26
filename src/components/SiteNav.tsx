"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { BrandLink } from "./Brand";
import { ThemeToggle } from "./ThemeToggle";

const LINKS = [
  { href: "/workspace", label: "Workspace" },
  { href: "/demo", label: "Demo" },
  { href: "/safety", label: "Safety" },
  { href: "/evaluation", label: "Evaluation" },
  { href: "/review", label: "Review" },
] as const;

/** Top navigation for the secondary surfaces (demo, safety, evaluation, review). */
export function SiteNav({ emergencyHref = "/safety#emergency" }: { emergencyHref?: string }) {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-2 px-3 sm:gap-3 sm:px-6">
        <BrandLink />
        <nav aria-label="Primary" className="ml-1 flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {LINKS.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "min-h-9 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[13px] font-semibold transition-colors sm:px-3",
                  active ? "bg-surface2 text-ink" : "text-muted hover:text-ink",
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <Link
          href={emergencyHref}
          className="inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-red/45 bg-[var(--red-soft)] px-2.5 text-[12.5px] font-semibold text-red"
        >
          <ShieldAlert aria-hidden size={14} />
          <span className="hidden sm:inline">Emergency · 112</span>
          <span className="sm:hidden">112</span>
        </Link>
        <ThemeToggle />
      </div>
    </header>
  );
}
