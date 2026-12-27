import { cn } from "@/lib/utils";

/** Round avatar: uploaded profile photo (data URL or URL) or initials fallback. */
export function UserAvatar({
  image,
  name,
  size = 28,
  className,
}: {
  image?: string | null;
  name?: string | null;
  size?: number;
  className?: string;
}) {
  const label = (name ?? "").trim() || "Guest";
  const initials =
    label
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "G";

  if (image) {
    return (
      <span
        aria-hidden="true"
        className={cn("shrink-0 rounded-full bg-cover bg-center ring-1 ring-line", className)}
        style={{
          width: size,
          height: size,
          backgroundImage: `url("${image.replace(/["\\\r\n]/g, "")}")`,
        }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#8e8bff]/45 to-[#ff7a45]/50 font-mono font-semibold text-ink ring-1 ring-line",
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.38)) }}
    >
      {initials}
    </span>
  );
}
