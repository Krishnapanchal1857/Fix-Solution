import { ShieldAlert, Timer } from "lucide-react";
import { DOMAIN_META, STATUS_LABEL } from "@/domain/constants";
import type { CaseState } from "@/domain/schemas";
import { displayStatus } from "@/domain/state";
import { cn } from "@/lib/utils";
import { DomainGlyph } from "./DomainGlyph";
import { StatusPill } from "./StatusPill";

function urgencyMeta(level: "emergency" | "urgent" | "routine" | null | undefined): { label: string; tone: string } | null {
  if (level === "emergency") return { label: "Emergency wording — investigation stopped", tone: "tag-red" };
  if (level === "urgent") return { label: "Priority wording", tone: "tag-amber" };
  if (level === "routine") return { label: "Routine priority", tone: "" };
  return null;
}

export function CaseHeader({
  state,
  mode,
  busy = false,
  as = "h1",
  children,
}: {
  state: CaseState;
  mode: "live" | "demo";
  busy?: boolean;
  as?: "h1" | "h2";
  children?: React.ReactNode;
}) {
  const Heading = as;
  const shown = displayStatus(state);
  const urgency = urgencyMeta(state.urgency?.level);
  const domainName = state.domain ? DOMAIN_META[state.domain].name : "Not classified yet";
  const Cat = state.classification?.label ?? null;

  return (
    <header className="panel px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="eyebrow mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{mode === "demo" ? "Demo scenario · fictional case" : "Investigation"}</span>
            <span aria-hidden>·</span>
            <span className="normal-case tracking-normal text-muted/90">{state.id}</span>
          </div>
          <Heading className="display m-0 max-w-[36ch] text-[28px] leading-[1.08] text-ink sm:text-[34px] lg:text-[38px]">{state.title}</Heading>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="tag">
              <DomainGlyph domain={state.domain} size={12} />
              {domainName}
            </span>
            {Cat && <span className="tag">{Cat}</span>}
            <StatusPill status={shown} running={busy && shown === "INVESTIGATING"} />
            {urgency && <span className={cn("tag", urgency.tone)}>{state.urgency?.level === "emergency" ? <ShieldAlert aria-hidden size={12} /> : null}{urgency.label}</span>}
            <span className="tag" title="Tool steps used out of the per-case budget">
              <Timer aria-hidden size={12} /> Steps {state.budget.steps}/{state.budget.maxSteps}
            </span>
          </div>
          {state.objective && (
            <p className="mt-2.5 mb-0 line-clamp-2 max-w-[80ch] text-[13px] leading-relaxed text-muted">
              <span className="font-semibold text-soft">Objective: </span>
              {state.objective}
            </p>
          )}
          {shown === "PAUSED" && (
            <p className="mt-2 mb-0 text-[12.5px] leading-relaxed text-soft">
              Paused — {STATUS_LABEL.PAUSED}. {state.nextAction ?? "Run the investigation to resume from the saved step."}
            </p>
          )}
        </div>
        {children && <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>}
      </div>
    </header>
  );
}
