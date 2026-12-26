# FixSolution — UI Interaction Plan

## 1. Concept

The interface is an **investigation instrument**, not a website with a chatbot. The central object is a live case that the person can watch, inspect, steer and pause. Visual language: deep ink/charcoal surfaces in dark mode, warm paper in light mode, a single signal-orange accent for agent action, teal only for checked-source states, amber for uncertainty and red reserved for emergency. Typography pairs a characterful serif display face with a precise sans and monospace metadata. No generic gradients, chat bubbles or decorative dashboard cards.

## 2. Surfaces

### `/workspace` — Investigation console
- **Signal rail (left, desktop):** brand mark, New investigation, Safety shortcut, Demo, Evaluation, theme toggle. On mobile it becomes a top bar plus a bottom sheet trigger for case memory.
- **Case memory strip:** recent cases with domain glyph, title, status pill and relative time; actions resume or delete. Cases are owned by the signed guest session.
- **Intake sheet (empty state):** one large prompt ("What went wrong?") with a domain hint line. Attachments dropzone (images/PDF), location field with consent checkbox and a "Use demo area" helper, language selector, advanced disclosure for optional display name. Separate, unchecked consent switches for AI processing, evidence storage and optional research use. No long form; only the description is required. Location and upload are requested contextually.
- **Investigation canvas (active):**
  - Objective header: title, domain glyph, status, urgency, case id; controls Pause/Resume (run in progress), Delete.
  - **Mission timeline:** vertical node graph. Each node is one actual tool call or system decision with icon, plain-language label, duration, expandable "why this step" reason, validated arguments, observation summary and provenance tag. Clicking a node syncs the inspector. Node states: running / done / needs-you / blocked / emergency. `aria-live="polite"` announces new nodes.
  - **Decision dock:** appears when the agent needs the person: clarification options, missing location, evidence confirmation, approval card (exact payload, what will be shared, Approve / Edit / Reject), reference entry, follow-up scheduling. The agent never proceeds past a decision dock without the corresponding action.
  - **Outcome panel:** recommendation, confidence explanation, next action, official channel button (opens in a new tab, labelled handoff not submission), "I submitted it" and "It was resolved" controls with provenance notes.
- **Inspector (right, desktop; tabbed drawer on mobile):** Evidence / Findings / Sources / Draft / Case log. Evidence shows preview thumbnail (owned route), extracted text with confidence highlights, missing fields and confirmation status. Sources show section, official link, last checked date, next review date, review status and caveats. Draft shows version, claim-by-claim verification and the edit workspace. Case log is the provenance-labelled event trail.

### `/demo` — Reference demo
- Explicit banner: **"Demonstration only — fictional data, simulated actions and no real government submission."** Present on the page and passed into the demo state so it cannot be mistaken for live guidance.
- Four fictional scenarios: pothole + location, alleged bribe request, packaged-food label with a misread additive code, and a women's-safety non-emergency stalking incident (with emergency notice).
- Scenario card opens the same timeline/canvas components in demo mode. The engine executes live in a sandbox; the client reveals events at a readable pace with a speed control and allows clicking any step. Where the demo asks a question (e.g., confirm INS 621), the user answers; approval is explicit; after handoff the user can simulate "mark submitted" and follow-up to see provenance. All such actions are labelled simulated.
- Each step expansion includes "Why the agent chose this" and "What would change the path".

### `/safety` — Women's Safety Companion
- Emergency panel is the first content in DOM order: **112** and **181** call actions, 112 India emergency info, official Women Helpline link, note that FixSolution does not dispatch help and calls depend on network/device. No sign-in, no form, no AI needed.
- Below: trip check-in (start, expected end, remaining time, "I reached safely", local timer), trusted-contact sharing card with off-by-default explicit opt-in, contact label, visible status and one-tap Stop. Because no outbound messaging provider is configured, activation is clearly labelled **"Simulated on this device — no message is sent"**, and browser geolocation is only requested on an explicit click.
- Incident note builder lets the user open a private workspace case or copy a factual timeline; no risk of confronting an alleged offender is suggested.
- Discreet mode reduces visual prominence only and states it does not hide the app from device monitoring.

### `/evaluation` — Evaluation dashboard
- Data completeness strip: dataset version, synthetic flag, model version, last run, environment. Capability tabs: Classification, Calibration, Emergency gate, FoodSafe, Agent safety, Legal verification. Shows per-class table, confusion matrix, reliability bins, failed predictions, OOD slice, thresholds and gates. A persistent "bootstrap evaluation — not real-world accuracy" notice when `synthetic` is true. Model history and drift delta versus previous recorded version.

### `/review` — Human review queue (token-gated API)
- Minimal reviewer console: enter reviewer token (kept in memory only), list uncertain items with model prediction/confidence, enter corrected label and note. Guidance states corrections are reviewer opinions, not automatically training truth. No raw case narrative beyond the reviewed snippet.

## 3. Interaction states and motion

- States: idle → creating → running → needs information → awaiting approval → approved/handoff → user reported submitted → follow-up → user reported resolved / closed. Every state has a distinct pill and plain-language explanation.
- Motion: 180–320 ms ease-out reveals for new timeline nodes and inspector content; pulse only on an actively running node; `prefers-reduced-motion` disables transforms and reveals instantly. No looping decorative animation.
- Loading shows real stage labels from streamed events, not a generic spinner.
- Errors: actionable inline message with retry; provider absence explained in-context ("Photo analysis is not configured here. Describe what is visible or type the label text.").

## 4. Accessibility and responsiveness

- Mobile-first: single column, sticky status bar, bottom tab switch Canvas / Evidence / Sources / Draft; touch targets ≥ 44 px.
- Landmarks (`header`, `nav`, `main`, `aside`), one `h1` per view, ordered headings, visible focus rings, keyboard-operable disclosure nodes (native buttons), labelled inputs and error associations.
- Status never conveyed by colour alone (icon + text + pill). Contrast targets WCAG AA on both themes. Theme respects saved choice then system preference.
- Language selection updates guidance templates and `lang` where feasible; English, Hindi and Marathi available; unvalidated translations are labelled as such.

## 5. Design QA checklist

- No element exists without information or an action.
- No generic "Verified" badge; every provenance label says what was checked and by whom.
- No "safe to eat", "unsafe", "FIR filed", "complaint submitted" or rescue guarantee unless backed by the specific state (and these phrases are blocked in relevant outputs).
- Emergency guidance is reachable in one click from any main surface and needs no session.
- Demo statement visible without scrolling on initial `/demo` viewport.
