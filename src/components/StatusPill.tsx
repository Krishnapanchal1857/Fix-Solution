import {
  CheckCircle2,
  Clock,
  FileText,
  Hourglass,
  LoaderCircle,
  MessageCircleQuestion,
  PauseCircle,
  Send,
  ShieldAlert,
  ThumbsUp,
  UserCheck,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { STATUS_LABEL, type CaseStatus } from "@/domain/constants";
import { cn } from "@/lib/utils";

const META: Record<CaseStatus, { tone: string; Icon: LucideIcon }> = {
  DRAFT: { tone: "", Icon: FileText },
  INVESTIGATING: { tone: "tag-accent", Icon: LoaderCircle },
  NEEDS_INFORMATION: { tone: "tag-amber", Icon: MessageCircleQuestion },
  AWAITING_USER_APPROVAL: { tone: "tag-amber", Icon: ThumbsUp },
  APPROVED: { tone: "tag-teal", Icon: Send },
  ANALYSIS_COMPLETE: { tone: "tag-teal", Icon: CheckCircle2 },
  USER_REPORTED_SUBMITTED: { tone: "tag-teal", Icon: UserCheck },
  FOLLOW_UP_DUE: { tone: "tag-amber", Icon: Hourglass },
  USER_REPORTED_RESOLVED: { tone: "tag-teal", Icon: CheckCircle2 },
  REFERRED_TO_EMERGENCY: { tone: "tag-red", Icon: ShieldAlert },
  CLOSED_BY_USER: { tone: "", Icon: XCircle },
  PAUSED: { tone: "tag-amber", Icon: PauseCircle },
};

/** Placeholder icons kept for label consistency in dashboards. */
export const STATUS_ICONS = { Clock };

export function StatusPill({
  status,
  running = false,
  className,
}: {
  status: CaseStatus;
  running?: boolean;
  className?: string;
}) {
  const meta = META[status];
  const Icon = meta.Icon;
  return (
    <span className={cn("tag", meta.tone, className)} title={`Case status: ${STATUS_LABEL[status]}`}>
      <Icon aria-hidden size={12} className={cn(running && status === "INVESTIGATING" && "animate-spin")} />
      <span>{STATUS_LABEL[status]}</span>
    </span>
  );
}
