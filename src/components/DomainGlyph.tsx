import { CircleDot, Landmark, Shield, Utensils } from "lucide-react";
import { cn } from "@/lib/utils";

export function DomainGlyph({
  domain,
  size = 16,
  className,
}: {
  domain: "civic" | "food" | "safety" | null | undefined;
  size?: number;
  className?: string;
}) {
  const color =
    domain === "civic"
      ? "text-civic"
      : domain === "food"
        ? "text-food"
        : domain === "safety"
          ? "text-safety"
          : "text-muted";
  const Icon = domain === "civic" ? Landmark : domain === "food" ? Utensils : domain === "safety" ? Shield : CircleDot;
  return <Icon aria-hidden size={size} className={cn("shrink-0", color, className)} />;
}
