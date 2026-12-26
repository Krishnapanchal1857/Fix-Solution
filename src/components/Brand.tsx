import Link from "next/link";

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span
        aria-hidden
        className="relative grid h-8 w-8 shrink-0 place-items-center rounded-[10px] border border-line-strong bg-surface2"
      >
        <span className="absolute h-[3px] w-4 rounded-full bg-accent" />
        <span className="absolute right-[8px] top-[8px] h-1.5 w-1.5 rounded-full bg-teal" />
        <span className="absolute bottom-[8px] left-[8px] h-1.5 w-1.5 rounded-full bg-amber" />
      </span>
      {!compact && <span className="font-serif text-[22px] leading-none tracking-tight">FixSolution</span>}
    </span>
  );
}

export function BrandLink({ href = "/workspace" }: { href?: string }) {
  return (
    <Link href={href} aria-label="FixSolution workspace" className="inline-flex items-center rounded-lg">
      <BrandMark />
    </Link>
  );
}
