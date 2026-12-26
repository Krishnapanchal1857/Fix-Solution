import { BadgeCheck, Building2, ScanText, Sparkles, User, UserCheck, type LucideIcon } from "lucide-react";
import { PROVENANCE_LABEL, type Provenance } from "@/domain/constants";
import { cn } from "@/lib/utils";

/**
 * Every provenance label says what was checked and by whom. There is no
 * generic "verified" badge anywhere in the interface.
 */
const META: Record<Provenance, { tone: string; Icon: LucideIcon; detail: string }> = {
  USER_PROVIDED: { tone: "", Icon: User, detail: "Stated by you in this case. Not independently checked." },
  MODEL_INFERRED: {
    tone: "",
    Icon: Sparkles,
    detail: "Produced by software analysis (classifier, rules, planner, draft template or summary). Not a human finding.",
  },
  OCR_EXTRACTED: {
    tone: "",
    Icon: ScanText,
    detail: "Read from a label or document image by the configured perception provider. May be misread.",
  },
  OFFICIAL_SOURCE_VERIFIED: {
    tone: "tag-teal",
    Icon: BadgeCheck,
    detail: "Checked against the linked record in the versioned registry or an official source. Not human-reviewed.",
  },
  HUMAN_REVIEWED: {
    tone: "tag-teal",
    Icon: UserCheck,
    detail: "Reviewed by a named human reviewer. Reviewer opinions are not automatic training truth.",
  },
  USER_CONFIRMED: {
    tone: "tag-amber",
    Icon: UserCheck,
    detail: "Confirmed by you. This is your statement, not an agency or source check.",
  },
  AGENCY_CONFIRMED: {
    tone: "tag-teal",
    Icon: Building2,
    detail: "Confirmed by the agency itself. FixSolution has no submission integration and never generates this tag.",
  },
};

export function ProvenanceTag({ value, className }: { value: Provenance; className?: string }) {
  const meta = META[value];
  const Icon = meta.Icon;
  return (
    <span className={cn("tag", meta.tone, className)} title={meta.detail}>
      <Icon aria-hidden size={11} />
      <span>{PROVENANCE_LABEL[value]}</span>
    </span>
  );
}
