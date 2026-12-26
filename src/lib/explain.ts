/** Shared client-side labels and explanations. No server imports. */

export const EVENT_STATUS_LABEL: Record<string, string> = {
  active: "Running",
  done: "Done",
  needs_user: "Needs you",
  blocked: "Blocked",
  emergency: "Emergency",
  info: "Note",
  error: "Failed",
};

/** Used on the demo timeline and in the inspector: what input would have changed this step. */
export const WHAT_WOULD_CHANGE_PATH: Record<string, string> = {
  classify_issue:
    "Clearer detail about what happened (and where) can change the category, its confidence, and every registry lookup that follows. Below the confidence threshold the agent asks one clarifying question instead of guessing.",
  check_urgency:
    "Immediate-danger wording routes to emergency guidance before any AI step. Priority wording flags a case without treating it as an emergency. This is a phrase gate, not a risk prediction.",
  analyze_photo:
    "No photo, an unreadable photo, or no configured perception provider skips visual analysis; you describe what is visible instead and the photo is marked not analyzed.",
  extract_document_or_label:
    "A readable label (or typed label text) replaces the request for typed text. A different printed code changes the additive reference lookup, and an unclear character forces a confirmation question.",
  reverse_geocode:
    "Without location consent, or with a place outside the pilot registry, the coverage is marked out of scope or unknown and most authority lookups are withheld.",
  lookup_authority:
    "A different category or area matches a different registry entry. No eligible entry means no handoff and the route stays UNKNOWN.",
  retrieve_legal_sources:
    "Category and area tags select candidates. No candidates means no legal record is even considered; candidates are never shown as law at this step.",
  verify_legal_match:
    "A record that is UNVERIFIED, stale, superseded or outside its jurisdiction is withheld. Only an opened official source can be shown, always marked not human-reviewed.",
  lookup_food_additive:
    "A confirmed code looks up a bootstrap reference entry; an unknown code is reported as unknown rather than guessed. Permitted use still depends on food category, conditions and maximum level.",
  check_duplicates:
    "Recent cases from the same session can be linked; cases from other sessions are never visible.",
  ask_user:
    "Your answer is recorded as user-confirmed and the planner re-runs classification, location lookup or label reading with it.",
  draft_complaint:
    "Categories that do not need a draft skip drafting. The draft is assembled deterministically from recorded facts and eligible sources — not free-form model prose.",
  verify_draft:
    "Unsupported section numbers, deadlines, phone numbers, URLs or conclusory wording block approval until the draft is edited and passes again.",
  request_approval:
    "Rejecting ends the handoff path. Editing the draft invalidates this request and requires fresh verification and a fresh approval.",
  open_official_channel:
    "Only a matching approval for this exact request, channel and draft version prepares the handoff. Approval never submits anything.",
  finish:
    "A pending question, a pending approval or an unverified draft prevents finishing. A referral to emergency guidance ends all other steps.",
};

export const QUESTION_KIND_LABEL: Record<string, string> = {
  clarification: "Clarifying question",
  location: "Location needed",
  evidence_confirmation: "Confirm label text",
  missing_info: "More information needed",
};

export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
