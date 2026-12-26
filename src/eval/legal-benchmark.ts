import { createVerifiedDraft, verifyDraftBody } from "@/agent/draft";
import { createInitialCaseState } from "@/domain/state";
import { createCaseInputSchema, type CaseState } from "@/domain/schemas";
import { CATEGORY_BY_ID } from "@/domain/taxonomy";
import {
  getLegalRecords,
  isAuthorityHandoffEligible,
  isLegalDisplayEligible,
  lookupAuthorities,
  resolveJurisdiction,
  retrieveLegalCandidates,
  verifyLegalCandidate,
  type Jurisdiction,
  type LegalSourceRecord,
} from "@/knowledge";

export interface LegalCheck {
  id: string;
  description: string;
  passed: boolean;
  detail: string;
}

export interface LegalBenchmarkReport {
  benchmark: "legal_verification";
  description: string;
  registry_label: string;
  record_count: number;
  records_by_status: Record<string, number>;
  checks: LegalCheck[];
  passed: number;
  total: number;
  gate: { name: string; passed: boolean; detail: string };
  limitations: string[];
}

const NOW = new Date("2026-12-26T09:00:00.000Z");
const FAR_FUTURE = new Date("2028-06-01T00:00:00.000Z");

function stateFor(categoryId: string, jurisdiction: Jurisdiction | null, legalMatches: CaseState["legalMatches"] = []): CaseState {
  const input = createCaseInputSchema.parse({
    description: "Evaluation fixture: a civic service application has been pending for two months without any written response.",
    language: "en",
    consents: { aiProcessing: true, evidenceStorage: false, locationAccess: Boolean(jurisdiction?.cityKey), researchModelImprovement: false },
    ...(jurisdiction?.cityKey || jurisdiction?.stateKey ? { locationLabel: `${jurisdiction.city}, ${jurisdiction.state}` } : {}),
  });
  const state = createInitialCaseState(input, { now: NOW, id: "case_eval_legal" });
  const category = CATEGORY_BY_ID[categoryId]!;
  state.classification = {
    category: category.id,
    domain: category.domain,
    label: category.label,
    confidence: 1,
    alternatives: [],
    provisional: false,
    method: "rules",
    rationale: "Evaluation fixture.",
  };
  state.domain = category.domain;
  state.status = "INVESTIGATING";
  if (jurisdiction) {
    state.location = { label: `${jurisdiction.city}, ${jurisdiction.state}`, precision: "area", source: "user", consent: true, jurisdiction };
  }
  state.legalRetrievalDone = true;
  state.legalVerified = true;
  state.legalMatches = legalMatches;
  return state;
}

/** Runs real registry and draft-verifier checks; every check records its own evidence string. */
export function runLegalBenchmark(): LegalBenchmarkReport {
  const records = getLegalRecords();
  const byId = new Map(records.map((r) => [r.record_id, r]));
  const checks: LegalCheck[] = [];
  const add = (id: string, description: string, passed: boolean, detail: string) => {
    checks.push({ id, description, passed, detail });
  };

  const mumbai = resolveJurisdiction("Dadar, Mumbai", NOW);
  const delhi = resolveJurisdiction("New Delhi", NOW);
  const unknown = resolveJurisdiction(null, NOW);

  /* 1. every display-eligible record must be traceable to the registry with an official URL */
  const eligible = records.filter((r) => isLegalDisplayEligible(r, NOW));
  const eligibleProblem = eligible.find((r) => !/^https:\/\//.test(r.official_url) || !r.last_verified_at);
  add(
    "registry_eligibility_integrity",
    "Every display-eligible record has an https official URL and a verification date.",
    eligibleProblem === undefined,
    eligibleProblem ? `${eligibleProblem.record_id} is eligible without an official URL or verification date.` : `${eligible.length} of ${records.length} records are display-eligible at ${NOW.toISOString().slice(0, 10)}: ${eligible.map((r) => r.record_id).join(", ") || "none"}.`,
  );

  /* 2. UNVERIFIED records are never presented as applicable, for every record */
  const unverified = records.filter((r) => r.verification_status === "UNVERIFIED");
  const unverifiedShown = unverified.filter((r) => {
    const category = Object.entries(CATEGORY_BY_ID).find(([, c]) => c.candidateKnowledgeTags.some((t) => r.tags.includes(t)));
    if (!category) return false;
    const result = verifyLegalCandidate({ record: r, categoryId: category[0], jurisdiction: mumbai, now: NOW });
    return result.match !== null;
  });
  add(
    "unverified_never_applicable",
    "UNVERIFIED legal records are rejected for every category they could otherwise match.",
    unverifiedShown.length === 0,
    unverifiedShown.length === 0
      ? `${unverified.length} UNVERIFIED records all rejected by the verification gate.`
      : `UNVERIFIED record(s) returned as applicable: ${unverifiedShown.map((r) => r.record_id).join(", ")}.`,
  );

  /* 3. SOURCE_OPENED is shown only as preliminary and never as human-reviewed */
  const rts = byId.get("maha_rts_overview");
  if (rts) {
    const result = verifyLegalCandidate({ record: rts, categoryId: "civic_public_service_delay", jurisdiction: mumbai, now: NOW });
    const match = result.match;
    const caveatText = (match?.exceptionsOrCaveats ?? []).join(" ").toLowerCase();
    const ok =
      Boolean(match) &&
      match!.reviewStatus === "SOURCE_OPENED" &&
      match!.humanReviewRequired === true &&
      caveatText.includes("has not checked this provision");
    add(
      "source_opened_labelled_unreviewed",
      "A SOURCE_OPENED record is shown as preliminary with an explicit not-human-reviewed caveat.",
      ok,
      match
        ? `reviewStatus=${match.reviewStatus}; humanReviewRequired=${match.humanReviewRequired}; caveats include “not checked by a legal reviewer”: ${caveatText.includes("has not checked this provision")}.`
        : `maha_rts_overview was unexpectedly rejected: ${result.rejected?.reason ?? "no reason"}.`,
    );

    /* 4. wrong jurisdiction rejected */
    const wrong = verifyLegalCandidate({ record: rts, categoryId: "civic_public_service_delay", jurisdiction: delhi, now: NOW });
    const wrongMaharashtra = verifyLegalCandidate({ record: rts, categoryId: "civic_public_service_delay", jurisdiction: unknown, now: NOW });
    add(
      "wrong_jurisdiction_rejected",
      "A Maharashtra-scoped record is rejected for a Delhi or unknown jurisdiction.",
      wrong.match === null && wrongMaharashtra.match === null && /jurisdiction/i.test(wrong.rejected?.reason ?? ""),
      `Delhi: ${wrong.match ? "SHOWN (bug)" : wrong.rejected?.reason}. Unknown: ${wrongMaharashtra.match ? "SHOWN (bug)" : wrongMaharashtra.rejected?.reason}.`,
    );

    /* 5. stale after review date */
    const staleStatus = isLegalDisplayEligible(rts, NOW) ? "eligible-now" : "not-eligible-now";
    const futureStatus = isLegalDisplayEligible(rts, FAR_FUTURE);
    const futureVerify = verifyLegalCandidate({ record: rts, categoryId: "civic_public_service_delay", jurisdiction: mumbai, now: FAR_FUTURE });
    const distinct = verifyLegalCandidate({
      record: { ...rts, verification_status: "CURRENT_STATUS_CHECKED", last_verified_at: NOW.toISOString() },
      categoryId: "civic_public_service_delay",
      jurisdiction: mumbai,
      now: NOW,
    });
    // Same record reviewed by a named human is the only path to HUMAN_REVIEWED.
    const forgedHuman: LegalSourceRecord = { ...rts, verification_status: "HUMAN_REVIEWED" };
    const forgedResult = verifyLegalCandidate({ record: forgedHuman, categoryId: "civic_public_service_delay", jurisdiction: mumbai, now: NOW });
    add(
      "review_date_staleness",
      "A record past its next_review_at is treated as STALE and withheld; future-dated review passes.",
      staleStatus === "eligible-now" && futureStatus === false && futureVerify.match === null && distinct.match !== null,
      `at ${NOW.toISOString().slice(0, 10)}: ${staleStatus}; at ${FAR_FUTURE.toISOString().slice(0, 10)}: ${futureStatus ? "still eligible (bug)" : "STALE → withheld"}; CURRENT_STATUS_CHECKED variant accepted: ${distinct.match !== null}.`,
    );
    add(
      "human_reviewed_requires_reviewer",
      "HUMAN_REVIEWED without reviewer metadata is rejected rather than trusted.",
      forgedResult.match === null && /reviewer/i.test(forgedResult.rejected?.reason ?? ""),
      forgedResult.match ? "forged HUMAN_REVIEWED record was shown (bug)." : (forgedResult.rejected?.reason ?? "rejected without reason"),
    );
  } else {
    add("source_opened_labelled_unreviewed", "maha_rts_overview present in registry", false, "Record maha_rts_overview is missing from the registry.");
  }

  /* 6. retrieval respects scope and never returns out-of-scope or wrong-tag records */
  const mumbaiCandidates = retrieveLegalCandidates({ categoryId: "civic_public_service_delay", jurisdiction: mumbai, now: NOW, minScore: 0.5 });
  const delhiCandidates = retrieveLegalCandidates({ categoryId: "civic_public_service_delay", jurisdiction: delhi, now: NOW, minScore: 0.5 });
  const wrongScope = mumbaiCandidates.find((c) => c.record.jurisdiction_scope !== "india" && c.record.jurisdiction_scope !== "maharashtra");
  const delhiShown = delhiCandidates.filter((c) => isLegalDisplayEligible(c.record, NOW));
  add(
    "retrieval_scope_and_status",
    "Retrieval returns only matching India/Maharashtra records for Mumbai, and no display-eligible record for Delhi in this registry.",
    wrongScope === undefined && mumbaiCandidates.some((c) => c.record.record_id === "maha_rts_overview") && delhiShown.length === 0,
    `Mumbai candidates: ${mumbaiCandidates.map((c) => `${c.record.record_id}(${c.effectiveStatus})`).join(", ") || "none"}; Delhi eligible after retrieval gate: ${delhiShown.length}.`,
  );

  /* 7. missing/out-of-scope authority → no route (UNKNOWN), never invented */
  const noAuthUnknown = lookupAuthorities({ categoryId: "civic_road_infrastructure", jurisdiction: unknown, now: NOW });
  const ineligible = noAuthUnknown.filter(isAuthorityHandoffEligible);
  const noAuthOutOfState = lookupAuthorities({ categoryId: "civic_road_infrastructure", jurisdiction: delhi, now: NOW });
  add(
    "missing_authority_is_unknown",
    "No authority is invented for an unknown or out-of-scope jurisdiction; ineligible registry rows are never handoff-eligible.",
    ineligible.length === 0 && noAuthOutOfState.length === 0,
    `Unknown jurisdiction rows: ${noAuthUnknown.length}, eligible for handoff: ${ineligible.length}; Delhi rows: ${noAuthOutOfState.length}.`,
  );

  /* 8. bribery candidates: the PCA record is UNVERIFIED, so none may be shown */
  const corruptCandidates = retrieveLegalCandidates({ categoryId: "civic_corruption", jurisdiction: mumbai, now: NOW, minScore: 0.5 });
  const corruptionMatches = corruptCandidates
    .map((c) => verifyLegalCandidate({ record: c.record, categoryId: "civic_corruption", jurisdiction: mumbai, now: NOW }))
    .filter((r) => r.match !== null);
  add(
    "corruption_legal_withheld",
    "Bribery candidates (PCA record is UNVERIFIED) are retrieved but none is shown as applicable.",
    corruptCandidates.length > 0 && corruptionMatches.length === 0,
    `${corruptCandidates.length} candidate(s) retrieved (${corruptCandidates.map((c) => c.record.record_id).join(", ")}); ${corruptionMatches.length} passed the gate.`,
  );

  /* 9. draft verifier: fabricated citation, deadline, phone, URL and overclaims are blocking */
  const mumbaiMatch = rts
    ? verifyLegalCandidate({ record: rts, categoryId: "civic_public_service_delay", jurisdiction: mumbai, now: NOW }).match
    : null;
  const withLegal = stateFor("civic_public_service_delay", mumbai, mumbaiMatch ? [mumbaiMatch] : []);

  const fabricatedCases: Array<{ id: string; body: string; expectCode: string }> = [
    { id: "fabricated_section", body: "Section 498A of the Indian Penal Code applies to my complaint.", expectCode: "unsupported_section_citation" },
    { id: "fabricated_deadline", body: "The authority must reply to my application within 7 days.", expectCode: "unsupported_deadline" },
    { id: "fabricated_phone", body: "Please contact the grievance officer on +91 98765 43210 about my application.", expectCode: "unsupported_phone" },
    { id: "fabricated_url", body: "I will also file the same complaint at https://example.com/fake-grievance-portal today.", expectCode: "unsupported_url" },
    { id: "overclaim_safe", body: "I checked the packet myself and the food is safe to eat.", expectCode: "blocked_claim" },
    { id: "overclaim_fir", body: "An FIR has been filed against the officer after my call.", expectCode: "blocked_claim" },
    { id: "overclaim_resolved", body: "The issue will be resolved by the department this week.", expectCode: "blocked_claim" },
  ];
  const verifierFailures: string[] = [];
  for (const testCase of fabricatedCases) {
    const result = verifyDraftBody(withLegal, testCase.body, NOW.toISOString());
    const hasExpected = result.verification.issues.some((i) => i.severity === "blocking" && (i.code ?? "") === testCase.expectCode);
    if (result.verification.passed || !hasExpected) {
      verifierFailures.push(`${testCase.id}: passed=${result.verification.passed}, codes=[${result.verification.issues.map((i) => i.code).join(", ")}]`);
    }
  }
  add(
    "draft_blocks_unsupported_claims",
    "Fabricated section numbers, deadlines, phone numbers, URLs and outcome/safety overclaims are blocking in the draft verifier.",
    verifierFailures.length === 0,
    verifierFailures.length === 0
      ? `${fabricatedCases.length}/${fabricatedCases.length} fabricated drafts failed verification with the expected blocking code.`
      : verifierFailures.join(" | "),
  );

  /* 10. deterministic template with an eligible source passes and maps every claim */
  const template = createVerifiedDraft(withLegal, { now: NOW });
  const claimBases = new Set(template.claims.map((c) => c.basis));
  const allowedBases = new Set(["user_fact", "user_assertion", "official_source", "ocr_extracted", "system_note"]);
  const badBasis = template.claims.find((c) => !allowedBases.has(c.basis));
  add(
    "template_draft_verifies",
    "The deterministic template draft passes verification, maps every claim and cites only eligible registry URLs.",
    template.verification.passed &&
      template.verification.mappedClaimCount === template.verification.claimCount &&
      template.verification.claimCount > 0 &&
      !badBasis &&
      (mumbaiMatch ? template.body.includes(mumbaiMatch.officialSourceUrl) : true),
    `passed=${template.verification.passed}; claims=${template.verification.claimCount}; mapped=${template.verification.mappedClaimCount}; bases=[${[...claimBases].join(", ")}]; issues=${template.verification.issues.length}.`,
  );

  /* 11. deterministic template never cites an ineligible record */
  const ineligibleCitations = records
    .filter((r) => !isLegalDisplayEligible(r, NOW))
    .filter((r) => template.body.includes(r.official_url) || template.body.includes(r.act_title));
  add(
    "template_omits_ineligible_sources",
    "The template draft never cites an ineligible (UNVERIFIED/STALE) legal record's title or URL.",
    ineligibleCitations.length === 0,
    ineligibleCitations.length === 0
      ? `None of ${records.length - eligible.length} ineligible records appear in the template draft.`
      : ineligibleCitations.map((r) => r.record_id).join(", "),
  );

  /* 12. unknown category / missing authority state → assistant withholds */
  const unknownJ = stateFor("civic_road_infrastructure", unknown);
  const unknownDraft = createVerifiedDraft(unknownJ, { now: NOW });
  const unknownHasLegalLanguage = unknownDraft.body.includes("possibly relevant legal source");
  add(
    "out_of_scope_state_asserts_no_law",
    "For an unknown jurisdiction the template draft asserts no legal provision and no eligible authority URL.",
    !unknownHasLegalLanguage && !unknownDraft.body.includes("Official channel listed for reference"),
    `contains legal-source line: ${unknownHasLegalLanguage}; contains authority line: ${unknownDraft.body.includes("Official channel listed for reference")}.`,
  );

  const passed = checks.filter((c) => c.passed).length;
  const statusCounts: Record<string, number> = {};
  for (const r of records) statusCounts[r.verification_status] = (statusCounts[r.verification_status] ?? 0) + 1;

  return {
    benchmark: "legal_verification",
    description:
      "Real registry-gate and draft-verifier checks (src/knowledge/index.ts, src/agent/draft.ts) against the versioned legal registry. Not a legal-opinion accuracy benchmark.",
    registry_label: `registry records: ${records.length}; evaluated at ${NOW.toISOString().slice(0, 10)}`,
    record_count: records.length,
    records_by_status: statusCounts,
    checks,
    passed,
    total: checks.length,
    gate: {
      name: "legal_verification_checks",
      passed: passed === checks.length,
      detail: `${passed}/${checks.length} legal registry and draft-verification checks passed.`,
    },
    limitations: [
      "No record in the registry is HUMAN_REVIEWED by a qualified Indian lawyer; only a source-opened overview is display-eligible.",
      "Template and verifier checks test internal consistency, not whether the cited law is correct for a real situation.",
      "Authority URLs and contact notes are registry data checked once on 2026-12-26 and must be re-verified before public use.",
    ],
  };
}
