import type { CaseState } from "@/domain/schemas";

function icsEscape(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function icsDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/**
 * Builds a personal follow-up reminder as an iCalendar file. It is explicitly a
 * user-side reminder, not a legal deadline, and contains only the case title,
 * the user's note and the due time.
 */
export function buildFollowUpIcs(state: CaseState, now = new Date()): string | null {
  const followUp = state.followUp;
  if (!followUp || followUp.status !== "scheduled") return null;
  const start = new Date(followUp.dueAt);
  if (Number.isNaN(start.getTime())) return null;
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const title = state.isDemo ? `[Demo] Follow up: ${state.title}` : `Follow up: ${state.title}`;
  const description = [
    followUp.note,
    "",
    state.isDemo ? "Demo reminder with fictional data." : "Personal reminder created in FixSolution.",
    "This is not a legal deadline. FixSolution did not submit anything and does not contact any authority on your behalf.",
  ].join("\n");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//FixSolution//Follow-up Reminder//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${state.id}-${followUp.id}@fixsolution.local`,
    `DTSTAMP:${icsDate(now)}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(title.slice(0, 110))}`,
    `DESCRIPTION:${icsEscape(description.slice(0, 900))}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "DESCRIPTION:Follow-up reminder",
    "TRIGGER:-PT15M",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ];
  return lines.join("\r\n");
}
