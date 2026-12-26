import { z } from "zod";
import {
  CATEGORY_BY_ID,
  CATEGORIES,
  type CategoryDefinition,
} from "@/domain/taxonomy";
import { SOURCE_STATUS_LABEL } from "@/domain/constants";
import type {
  AuthorityMatch,
  CaseState,
  EvidenceItem,
  FoodAnalysis,
  PendingApproval,
  PendingQuestion,
  Urgency,
} from "@/domain/schemas";
import {
  addFinding,
  addFlag,
  hasFlag,
  newId,
  pendingConfirmationAnswer,
  removeFlagPrefix,
} from "@/domain/state";
import {
  getLegalRecords,
  isAuthorityHandoffEligible,
  lookupAuthorities,
  pickHandoffAuthority,
  resolveJurisdiction,
  retrieveLegalCandidates,
  verifyLegalCandidate,
  type LegalCandidate,
} from "@/knowledge";
import { assessEmergency, EMERGENCY_GUIDANCE } from "@/ai/emergency";
import { classifyText, CLASSIFIER_MODEL_VERSION } from "@/ai/classifier";
import {
  emptyLabelFields,
  extractAdditiveMentions,
  mergeConfirmationText,
  parseFoodLabel,
  type ExtractedLabelFields,
} from "@/ai/food-parser";
import {
  buildApprovalPreview,
  computeApprovalHash,
} from "./approval";
import { createVerifiedDraft, verifyExistingDraft } from "./draft";
import type { PlanInput, PlanProposal, Planner, ToolSpec } from "./types";
import { PlannerProviderError } from "./types";

/* ── Small helpers ───────────────────────────────────────────────────────── */

const emptyArgs = z.object({}).strict();

function classificationOptions(state: CaseState): string[] {
  const top = state.classification;
  if (!top) return [];
  const options = [top.label ?? top.category ?? ""];
  for (const alt of top.alternatives) options.push(alt.label);
  return options.filter(Boolean).slice(0, 3);
}

function normaliseConfirmedAnswer(answer: string): string {
  const trimmed = answer.trim();
  if (/^\d{2,4}(?:\([ivxIVX]+\)|[A-Za-z]{1,2})?$/.test(trimmed)) return `INS ${trimmed}`;
  return trimmed;
}

function labelFieldsForEvidence(food: FoodAnalysis): ExtractedLabelFields {
  return {
    productName: food.productName,
    brand: food.brand,
    ingredientsText: food.ingredients.length > 0 ? food.ingredients.join(", ") : null,
    allergensText: food.allergensDetected.length > 0 ? food.allergensDetected.join("; ") : null,
    nutritionText: null,
    netQuantity: null,
    fssaiLicence: food.licence?.raw ?? null,
    batch: null,
    dateMark: food.dateMark?.raw ?? null,
    claimsText: food.claims.length > 0 ? food.claims.map((c) => c.text).join("; ") : null,
  };
}

function labelEvidenceFor(state: CaseState): EvidenceItem | undefined {
  return state.evidence.find((e) => e.role === "label" || e.role === "document");
}

/* ── Tool implementations ────────────────────────────────────────────────── */

function classificationTool(): ToolSpec {
  return {
    name: "classify_issue",
    title: "Classify the reported issue",
    description:
      "Classify the description (plus any clarification the user supplied) into one of the 21 taxonomy categories using the versioned baseline model. Marks low-confidence results provisional. Run again after a free-text clarification if needed.",
    argsHint: "{} (no arguments)",
    schema: emptyArgs,
    timeoutMs: 2000,
    maxRetries: 0,
    async execute(_args, ctx, state) {
      const clarificationAnswers = state.clarifications
        .filter((c) => c.kind === "clarification")
        .map((c) => c.answer);
      const text = [state.description, ...clarificationAnswers].join("\n");
      const threshold = ctx.config.thresholds.classifierConfidence;

      // A selection from the exact category options is a user-confirmed label,
      // not a model prediction. The API also converts matching options directly.
      const direct = CATEGORIES.find((c) =>
        clarificationAnswers.some(
          (answer) => answer.toLowerCase() === c.label.toLowerCase() || answer.toLowerCase() === c.id.toLowerCase(),
        ),
      );
      let classification: NonNullable<CaseState["classification"]>;
      if (direct) {
        classification = {
          category: direct.id,
          domain: direct.domain,
          label: direct.label,
          confidence: 1,
          alternatives: [],
          provisional: false,
          method: "rules",
          rationale:
            "The user selected this category from the clarification options. This is a user-confirmed choice, not a model prediction.",
        };
      } else {
        const raw = classifyText(text);
        const provisional = raw.confidence < threshold;
        classification = {
          category: raw.label,
          domain: raw.domain,
          label: raw.labelName,
          confidence: raw.confidence,
          alternatives: raw.alternatives,
          provisional,
          method: "baseline_model",
          modelVersion: raw.modelVersion,
          rationale: provisional
            ? `Top calibrated probability ${(raw.confidence * 100).toFixed(1)}% is below the ${(threshold * 100).toFixed(0)}% threshold. Classification is provisional. Baseline trained on a synthetic bootstrap corpus (${raw.datasetVersion}); not real-world accuracy.`
            : `Top calibrated probability ${(raw.confidence * 100).toFixed(1)}% meets the ${(threshold * 100).toFixed(0)}% threshold. Baseline trained on a synthetic bootstrap corpus (${raw.datasetVersion}); not real-world accuracy.`,
        };
      }

      return {
        observation: `${classification.label} — ${(classification.confidence * 100).toFixed(1)}% calibrated confidence${classification.provisional ? " (provisional; below threshold)" : ""}.`,
        output: {
          category: classification.category,
          label: classification.label,
          confidence: classification.confidence,
          provisional: classification.provisional,
          method: classification.method,
          modelVersion: classification.modelVersion,
          datasetNotice: "Synthetic bootstrap baseline; not real-world accuracy.",
        },
        data: { classification },
        provenance: "MODEL_INFERRED",
      };
    },
    reduce(draft, _args, outcome, ctx) {
      const data = outcome.data as { classification: NonNullable<CaseState["classification"]> };
      draft.classification = data.classification;
      draft.domain = data.classification.domain;
      removeFlagPrefix(draft, "classification_provisional");
      removeFlagPrefix(draft, "needs_reclassify");
      if (data.classification.provisional) addFlag(draft, "classification_provisional");
      if (draft.clarifications.some((c) => c.kind === "clarification")) {
        addFlag(draft, "classification_user_clarified");
      }
      if (
        data.classification.provisional &&
        draft.domain !== "safety" &&
        !draft.isDemo &&
        draft.consents.researchModelImprovement
      ) {
        void ctx.recordReviewItem?.({
          caseId: draft.id,
          source: "classification",
          inputText: draft.description.slice(0, 400),
          predictedLabel: data.classification.category ?? "unknown",
          confidence: data.classification.confidence,
          modelVersion: data.classification.modelVersion ?? CLASSIFIER_MODEL_VERSION,
        });
      }
      return {};
    },
  };
}

function checkUrgencyTool(): ToolSpec {
  return {
    name: "check_urgency",
    title: "Check for urgent safety signals",
    description:
      "Run deterministic multilingual emergency rules over the user's words, clarifications and any analyzed evidence text. This is a safety check, not a risk score. A positive result stops the investigation and shows emergency guidance.",
    argsHint: "{} (no arguments)",
    schema: emptyArgs,
    timeoutMs: 1500,
    maxRetries: 0,
    guard(state) {
      if (hasFlag(state, "urgency_checked") && state.urgency) return "Urgency was already checked for this case state.";
      return null;
    },
    async execute(_args, _ctx, state) {
      const foodText = state.food?.rawText ?? "";
      const evidenceText = state.evidence
        .map((e) => {
          if (!e.analysis) return "";
          if (e.analysis.kind === "photo") {
            return [e.analysis.summary, ...e.analysis.observableFeatures, ...e.analysis.safetyObservations].join(" ");
          }
          return e.analysis.rawText;
        })
        .join("\n");
      const clarifications = state.clarifications.map((c) => c.answer).join("\n");
      const assessment = assessEmergency(
        [state.description, clarifications, foodText, evidenceText].join("\n"),
        "tool",
      );
      const output = {
        level: assessment.level,
        label: assessment.urgency.label,
        reasons: assessment.urgency.reasons,
        requiresEmergencyExit: assessment.urgency.requiresEmergencyExit,
      };
      return {
        observation:
          assessment.level === "emergency"
            ? "Immediate-danger signals matched the deterministic emergency rules. Emergency guidance takes priority over analysis."
            : assessment.level === "urgent"
              ? "Priority signals matched; this is not routed as an emergency but is flagged for attention."
              : "No immediate-danger phrase matched. This is not a guarantee of safety.",
        output,
        data: { urgency: assessment.urgency, level: assessment.level },
        status: assessment.level === "emergency" ? "emergency" : "done",
        provenance: "MODEL_INFERRED",
      };
    },
    reduce(draft, _args, outcome) {
      const data = outcome.data as { urgency: Urgency; level: Urgency["level"] };
      draft.urgency = data.urgency;
      addFlag(draft, "urgency_checked");
      if (data.level === "emergency") {
        addFlag(draft, "emergency_gate_triggered");
        addFlag(draft, "emergency_exit");
        draft.status = "REFERRED_TO_EMERGENCY";
        draft.nextAction = "Call 112 (or 181 for women's safety support) if you are in danger. This workspace is not an emergency responder.";
        addFlag(draft, "analysis_finished");
        return { emergency: true, stop: true, stopEvent: "run.completed", stopStatus: "emergency" };
      }
      return {};
    },
  };
}

function analyzePhotoTool(): ToolSpec {
  return {
    name: "analyze_photo",
    title: "Inspect the uploaded photo",
    description:
      "Send one uploaded photo (role: photo) to the configured perception provider for observable-feature analysis. If perception is not configured, the photo is marked unavailable and is not inspected. Never proves fault, ownership or responsibility.",
    argsHint: '{ "evidenceId": string } (must be an uploaded photo in this case)',
    schema: z.object({ evidenceId: z.string().min(1).max(80) }).strict(),
    timeoutMs: 45000,
    maxRetries: 0,
    guard(state, args) {
      const { evidenceId } = args as { evidenceId: string };
      const item = state.evidence.find((e) => e.id === evidenceId);
      if (!item) return "Evidence item not found in this case.";
      if (item.role !== "photo") return "This tool only analyzes evidence with role 'photo'.";
      if (item.analysis) return "This evidence item already has an analysis.";
      return null;
    },
    async execute(args, ctx, state) {
      const { evidenceId } = args as { evidenceId: string };
      const item = state.evidence.find((e) => e.id === evidenceId)!;
      if (!ctx.perception) {
        return {
          observation:
            "Photo analysis is not configured here. The photo was not inspected; describe what is visible in your own words.",
          output: { evidenceId, analyzed: false, reason: "perception_unavailable" },
          data: { evidenceId, unavailable: true, reason: "Photo analysis (perception provider) is not configured in this environment." },
          status: "blocked",
          provenance: "MODEL_INFERRED",
        };
      }
      try {
        const bytes = await ctx.loadEvidence(item);
        if (!bytes) {
          return {
            observation: "The stored photo could not be read. It was not analyzed.",
            output: { evidenceId, analyzed: false, reason: "evidence_unreadable" },
            data: { evidenceId, unavailable: true, reason: "The evidence file is missing or unreadable." },
            status: "blocked",
            provenance: "MODEL_INFERRED",
          };
        }
        const result = await ctx.perception.analyzePhoto({
          bytes,
          mimeType: item.mimeType,
          fileName: item.fileName,
        });
        return {
          observation: result.summary,
          output: {
            evidenceId,
            analyzed: true,
            provider: result.provider,
            possibleCategory: result.possibleCategory,
            confidence: result.confidence,
            safetyObservations: result.safetyObservations,
          },
          data: { evidenceId, result },
          provenance: "MODEL_INFERRED",
        };
      } catch (error) {
        return {
          observation: "Photo analysis was unavailable for this image. Nothing was concluded from it.",
          output: { evidenceId, analyzed: false, reason: "provider_error" },
          data: {
            evidenceId,
            unavailable: true,
            reason: `The perception provider did not return a usable result${error instanceof Error ? `: ${error.message.slice(0, 140)}` : "."}`,
          },
          status: "blocked",
          provenance: "MODEL_INFERRED",
        };
      }
    },
    reduce(draft, _args, outcome) {
      type PhotoOutcomeData =
        | { evidenceId: string; unavailable: true; reason: string }
        | {
            evidenceId: string;
            unavailable?: false;
            result: {
              provider: "gemini" | "fixture";
              summary: string;
              observableFeatures: string[];
              possibleCategory: string | null;
              confidence: number;
              safetyObservations: string[];
              caveats: string[];
            };
          };
      const data = outcome.data as PhotoOutcomeData;
      const item = draft.evidence.find((e) => e.id === data.evidenceId);
      if (!item) return {};
      if (data.unavailable) {
        item.status = "unavailable";
        addFinding(draft, {
          id: `photo-${item.id}`,
          kind: "evidence",
          title: "Photo not analyzed",
          detail: data.reason,
          provenance: "MODEL_INFERRED",
          sourceRefs: [item.id],
          needsReview: true,
        });
        return {};
      }
      const result = data.result;
      const status = result.confidence < 0.55 || !result.possibleCategory ? "needs_confirmation" : "analyzed";
      item.analysis = {
        kind: "photo",
        provider: result.provider,
        status,
        summary: result.summary,
        observableFeatures: result.observableFeatures,
        possibleCategory: result.possibleCategory,
        confidence: result.confidence,
        safetyObservations: result.safetyObservations,
        caveats: [
          ...result.caveats,
          ...(result.provider === "fixture" ? ["Fixture perception used for the demo — fictional observation, not an inspection."] : []),
        ],
        analyzedAt: new Date().toISOString(),
      };
      item.status = status;
      addFinding(draft, {
        id: `photo-${item.id}`,
        kind: "evidence",
        title: "Photo observation",
        detail: [
          result.summary,
          result.observableFeatures.length > 0 ? `Observed: ${result.observableFeatures.join("; ")}.` : "",
          ...result.caveats,
        ]
          .filter(Boolean)
          .join(" "),
        provenance: "MODEL_INFERRED",
        sourceRefs: [item.id],
        confidence: result.confidence,
        needsReview: true,
      });
      const safetyText = result.safetyObservations.join(". ");
      if (safetyText) {
        const assessment = assessEmergency(safetyText, "tool");
        if (assessment.level === "emergency") {
          draft.urgency = assessment.urgency;
          addFlag(draft, "urgency_checked");
          addFlag(draft, "emergency_gate_triggered");
          addFlag(draft, "emergency_exit");
          draft.status = "REFERRED_TO_EMERGENCY";
          draft.nextAction = "Call 112 (or 181 for women's safety support) if you are in danger. This workspace is not an emergency responder.";
          return { emergency: true, stop: true, stopEvent: "run.completed", stopStatus: "emergency" };
        }
      }
      return {};
    },
  };
}

function extractLabelTool(): ToolSpec {
  return {
    name: "extract_document_or_label",
    title: "Read the label or document",
    description:
      "Read a food label (or typed label text supplied by the user) into structured fields, additive codes, allergens and claims. If the perception provider is not configured, asks for typed text instead of guessing. Label reading is not a laboratory test.",
    argsHint: "{} (no arguments)",
    schema: emptyArgs,
    timeoutMs: 45000,
    maxRetries: 0,
    async execute(_args, ctx, state) {
      const now = ctx.now();
      const threshold = ctx.config.thresholds.ocrFieldConfidence;
      const labelEvidence = labelEvidenceFor(state);
      const pendingAnswer = pendingConfirmationAnswer(state);
      const confirmedText = pendingAnswer ? normaliseConfirmedAnswer(pendingAnswer.answer) : null;

      type ProviderRaw = {
        provider: "gemini" | "fixture";
        rawText: string;
        fields: ExtractedLabelFields;
        fieldConfidence: Record<string, number>;
        uncertainFields: string[];
        warnings: string[];
      };

      let providerRaw: ProviderRaw | null = null;
      let unavailableReason: string | null = null;
      let typedRaw: string | null = null;

      if (labelEvidence?.analysis?.kind === "label" && (labelEvidence.analysis.provider === "gemini" || labelEvidence.analysis.provider === "fixture")) {
        providerRaw = {
          provider: labelEvidence.analysis.provider,
          rawText: labelEvidence.analysis.rawText,
          fields: labelEvidence.analysis.fields,
          fieldConfidence: labelEvidence.analysis.fieldConfidence,
          uncertainFields: labelEvidence.analysis.uncertainFields,
          warnings: labelEvidence.analysis.warnings,
        };
      } else if (labelEvidence && ctx.perception) {
        try {
          const bytes = await ctx.loadEvidence(labelEvidence);
          if (!bytes) {
            unavailableReason = "The stored label image could not be read.";
          } else {
            const result = await ctx.perception.extractLabel({
              bytes,
              mimeType: labelEvidence.mimeType,
              fileName: labelEvidence.fileName,
            });
            providerRaw = {
              provider: result.provider,
              rawText: result.rawText,
              fields: result.fields,
              fieldConfidence: result.fieldConfidence,
              uncertainFields: result.uncertainFields,
              warnings: result.warnings,
            };
          }
        } catch (error) {
          unavailableReason = `Label extraction was unavailable${error instanceof Error ? `: ${error.message.slice(0, 140)}` : "."}`;
        }
      } else if (labelEvidence && !ctx.perception) {
        unavailableReason = "Photo/label analysis is not configured in this environment.";
      }

      if (!providerRaw && !unavailableReason && !confirmedText) {
        // No image provider result and no typed text yet.
        typedRaw = null;
      }
      // Any evidence-confirmation answer is applied as user-confirmed text,
      // either merged with provider output or on its own (typed-text mode).
      if (confirmedText) typedRaw = confirmedText;

      if (providerRaw) {
        const baseRaw = providerRaw.rawText;
        const rawForParse = typedRaw ? mergeConfirmationText(baseRaw, typedRaw) : baseRaw;
        const labelAnalysisId = labelEvidence?.id ?? null;
        const parsed = parseFoodLabel(
          {
            provider: providerRaw.provider,
            rawText: rawForParse,
            fields: providerRaw.fields,
            fieldConfidence: { ...providerRaw.fieldConfidence },
            uncertainFields: [...providerRaw.uncertainFields],
            warnings: [...providerRaw.warnings],
            labelEvidenceId: labelAnalysisId,
          },
          { ocrFieldThreshold: threshold, now, labelEvidenceId: labelAnalysisId },
        );

        let food: FoodAnalysis = parsed;
        if (typedRaw) {
          const confirmedKeys = new Set(
            extractAdditiveMentions(typedRaw)
              .map((m) => m.key)
              .filter((k): k is string => Boolean(k)),
          );
          // An ambiguous reading (e.g. "INS 62l") is normalised differently from the
          // clean code the user confirms ("INS 621"). Resolve it by the parser's own
          // suggested key for the raw mention so the confirmed reading replaces the
          // unclear one instead of lingering as an unresolved confirmation.
          const isResolvedByConfirmation = (check: FoodAnalysis["additiveChecks"][number]): boolean => {
            if (check.status !== "needs_confirmation" && check.status !== "ambiguous") return false;
            if (check.codeNormalized && confirmedKeys.has(check.codeNormalized)) return true;
            const suggested = extractAdditiveMentions(check.codeRaw)[0]?.key ?? null;
            return suggested !== null && confirmedKeys.has(suggested);
          };
          const remainingChecks = parsed.additiveChecks.filter((check) => !isResolvedByConfirmation(check));
          const needsConfirmation = remainingChecks.some(
            (check) => check.status === "needs_confirmation" || check.status === "ambiguous",
          );
          const flags = needsConfirmation
            ? parsed.flags
            : parsed.flags.filter((flag) => flag.code !== "confirmation_needed");
          if (!needsConfirmation) {
            flags.push({
              code: "user_confirmed_text",
              label: "User-confirmed text applied",
              detail: "The user supplied or confirmed label text; it was merged with the extracted text before parsing.",
              severity: "info",
            });
          }
          food = {
            ...parsed,
            additiveChecks: remainingChecks,
            flags,
            confirmationNeeded: needsConfirmation,
            updatedAt: now.toISOString(),
          };
        }
        return {
          observation: `Label text parsed: ${food.additiveChecks.length} additive code(s), ${food.allergensDetected.length} allergen signal(s), ${food.claims.length} claim(s), ${food.missingFields.length} missing field(s).${food.confirmationNeeded ? " Some text needs user confirmation." : ""}`,
          output: {
            provider: food.provider,
            additiveCodes: food.additiveChecks.map((c) => ({
              raw: c.codeRaw,
              normalized: c.codeNormalized,
              status: c.status,
              name: c.name,
            })),
            confirmationNeeded: food.confirmationNeeded,
            missingFields: food.missingFields,
            claimTopics: food.claims.map((c) => c.topic),
            userConfirmationApplied: Boolean(typedRaw),
          },
          data: { food, labelEvidenceId: labelEvidence?.id ?? null, usedClarificationId: pendingAnswer?.id ?? null },
          provenance: "OCR_EXTRACTED",
          status: food.confirmationNeeded ? "needs_user" : "done",
        };
      }

      if (typedRaw) {
        const parsed = parseFoodLabel(
          {
            provider: "typed_text",
            rawText: typedRaw,
            fields: emptyLabelFields(),
            fieldConfidence: {},
            uncertainFields: [],
            warnings: ["Text was typed or confirmed by the user; no image extraction was performed."],
            labelEvidenceId: labelEvidence?.id ?? null,
          },
          { ocrFieldThreshold: threshold, now, labelEvidenceId: labelEvidence?.id ?? null },
        );
        const food: FoodAnalysis = {
          ...parsed,
          confirmationNeeded: false,
          flags: [
            ...parsed.flags.filter((flag) => flag.code !== "confirmation_needed" && flag.code !== "no_additive_codes_read"),
            {
              code: "typed_text_source",
              label: "User-supplied label text",
              detail: "This reading is based on text typed by the user, not on OCR of an image.",
              severity: "info",
            },
          ],
          updatedAt: now.toISOString(),
        };
        return {
          observation: "Label text you supplied was parsed into structured fields, additive codes and claims.",
          output: {
            provider: "typed_text",
            additiveCodes: food.additiveChecks.map((c) => ({
              raw: c.codeRaw,
              normalized: c.codeNormalized,
              status: c.status,
              name: c.name,
            })),
            confirmationNeeded: false,
            missingFields: food.missingFields,
            claimTopics: food.claims.map((c) => c.topic),
            userConfirmationApplied: true,
          },
          data: { food, labelEvidenceId: labelEvidence?.id ?? null, usedClarificationId: pendingAnswer?.id ?? null },
          provenance: "OCR_EXTRACTED",
        };
      }

      return {
        observation:
          unavailableReason ??
          "No readable label text is available yet. Photo/label analysis is not configured here, so the user is asked to type the label text.",
        output: { needsTypedText: true, reason: unavailableReason ?? "No label text available." },
        data: {
          needsTypedText: true,
          reason: unavailableReason ?? "No label text is available yet.",
          labelEvidenceId: labelEvidence?.id ?? null,
        },
        status: "needs_user",
        provenance: "MODEL_INFERRED",
      };
    },
    reduce(draft, _args, outcome) {
      const data = outcome.data as
        | { needsTypedText: true; reason: string; labelEvidenceId: string | null }
        | { food: FoodAnalysis; labelEvidenceId: string | null; usedClarificationId: string | null };
      if ("needsTypedText" in data) {
        addFlag(draft, "label_needs_typed_text");
        if (data.labelEvidenceId) {
          const item = draft.evidence.find((e) => e.id === data.labelEvidenceId);
          if (item && item.status === "uploaded") item.status = "unavailable";
        }
        addFinding(draft, {
          id: "label-text-needed",
          kind: "evidence",
          title: "Label text needs to be typed or confirmed",
          detail: data.reason,
          provenance: "MODEL_INFERRED",
          sourceRefs: data.labelEvidenceId ? [data.labelEvidenceId] : [],
          needsReview: true,
        });
        return {};
      }

      const food = data.food;
      draft.food = food;
      removeFlagPrefix(draft, "label_needs_typed_text");
      removeFlagPrefix(draft, "label_confirmation_unresolved");
      removeFlagPrefix(draft, "additives_interpreted");
      if (data.usedClarificationId) addFlag(draft, `label_text_used:${data.usedClarificationId}`);
      if (food.confirmationNeeded && data.usedClarificationId) addFlag(draft, "label_confirmation_unresolved");

      if (data.labelEvidenceId) {
        const item = draft.evidence.find((e) => e.id === data.labelEvidenceId);
        if (item) {
          item.analysis = {
            kind: "label",
            provider: food.provider,
            status: food.confirmationNeeded ? "needs_confirmation" : "analyzed",
            rawText: food.rawText,
            fields: labelFieldsForEvidence(food),
            fieldConfidence: {},
            uncertainFields: food.missingFields.length > 0 ? [...food.missingFields] : [],
            warnings: food.flags.filter((f) => f.code === "extraction_warning" || f.code === "typed_text_source").map((f) => f.detail),
            analyzedAt: food.updatedAt,
          };
          item.status = food.confirmationNeeded ? "needs_confirmation" : "analyzed";
        }
      }
      addFinding(draft, {
        id: "label-reading",
        kind: "food",
        title: "Label text parsed (not a safety test)",
        detail: [
          food.missingFields.length > 0 ? `Not readable or not visible: ${food.missingFields.join(", ")}.` : "All tracked label fields were read.",
          food.confirmationNeeded ? "Some text needs user confirmation before it is relied on." : "No unresolved low-confidence additive code remains.",
          "This is an interpretation of visible or typed label text and does not prove adulteration, contamination, authenticity, or that the food is safe or unsafe to eat.",
        ].join(" "),
        provenance: food.provider === "typed_text" ? "USER_CONFIRMED" : "OCR_EXTRACTED",
        sourceRefs: data.labelEvidenceId ? [data.labelEvidenceId] : ["typed_label_text"],
        needsReview: true,
      });
      return {};
    },
  };
}

function reverseGeocodeTool(): ToolSpec {
  return {
    name: "reverse_geocode",
    title: "Map the area to registry coverage",
    description:
      "Map the user-provided location text to the versioned coverage registry (pilot: Mumbai; India-wide and Maharashtra-wide records exist). This is a text match, not live geocoding or proof of legal jurisdiction.",
    argsHint: "{} (no arguments; reads the case location label)",
    schema: emptyArgs,
    timeoutMs: 1000,
    maxRetries: 0,
    guard(state) {
      if (!state.location) return "No location has been supplied with consent.";
      if (state.location.jurisdiction) return "Jurisdiction coverage was already resolved for this location.";
      return null;
    },
    async execute(_args, ctx, state) {
      const jurisdiction = resolveJurisdiction(state.location?.label, ctx.now());
      return {
        observation: `Area interpreted as ${jurisdiction.city}, ${jurisdiction.state} — coverage status: ${jurisdiction.status.replace(/_/g, " ")}. ${jurisdiction.coverageNote}`,
        output: {
          city: jurisdiction.city,
          state: jurisdiction.state,
          status: jurisdiction.status,
          cityInPilot: jurisdiction.cityInPilot,
          stateInRegistry: jurisdiction.stateInRegistry,
          note: "Text match against versioned registry only; no live geocoder was called.",
        },
        data: { jurisdiction },
        provenance: "MODEL_INFERRED",
      };
    },
    reduce(draft, _args, outcome) {
      const { jurisdiction } = outcome.data as { jurisdiction: ReturnType<typeof resolveJurisdiction> };
      if (draft.location) draft.location = { ...draft.location, jurisdiction };
      addFlag(draft, "jurisdiction_resolved");
      removeFlagPrefix(draft, "authority_looked_up");
      addFinding(draft, {
        id: "jurisdiction",
        kind: "analysis",
        title: "Location coverage check",
        detail: `${jurisdiction.coverageNote} (Registry coverage check; no live geocoding or legal-jurisdiction determination.)`,
        provenance: "MODEL_INFERRED",
        sourceRefs: ["authorities-registry"],
        needsReview: false,
      });
      return {};
    },
  };
}

function lookupAuthorityTool(): ToolSpec {
  return {
    name: "lookup_authority",
    title: "Look up possible official channels",
    description:
      "Look up versioned authority registry entries for the issue category and resolved area. Returns primary/conditional/support fits with verification labels. UNVERIFIED entries are never eligible for automated handoff; no eligible entry means no automated route.",
    argsHint: "{} (no arguments; uses classification and resolved location)",
    schema: emptyArgs,
    timeoutMs: 1500,
    maxRetries: 0,
    guard(state) {
      if (!state.classification?.category) return "The issue must be classified before looking up authorities.";
      if (state.location && !state.location.jurisdiction) return "Resolve the supplied location before looking up authorities.";
      if (hasFlag(state, "authority_looked_up")) return "Authorities were already looked up for this case.";
      return null;
    },
    async execute(_args, ctx, state) {
      const categoryId = state.classification!.category!;
      const jurisdiction = state.location?.jurisdiction ?? null;
      const authorities = lookupAuthorities({ categoryId, jurisdiction, now: ctx.now() });
      const handoff = pickHandoffAuthority(authorities);
      return {
        observation:
          authorities.length === 0
            ? "No matching authority registry entry exists for this category and area. The route is UNKNOWN; no handoff can be prepared."
            : `${authorities.length} registry channel candidate(s); ${authorities.filter(isAuthorityHandoffEligible).length} eligible for handoff after approval.${handoff ? ` First eligible: ${handoff.name}.` : " No eligible handoff channel."}`,
        output: {
          authorities: authorities.map((a) => ({
            id: a.authorityId,
            name: a.name,
            fit: a.fit,
            status: a.verificationStatus,
            eligibleForHandoff: isAuthorityHandoffEligible(a),
          })),
          eligibleHandoffId: handoff?.authorityId ?? null,
        },
        data: { authorities },
        provenance: "OFFICIAL_SOURCE_VERIFIED",
      };
    },
    reduce(draft, _args, outcome) {
      const { authorities } = outcome.data as { authorities: AuthorityMatch[] };
      draft.authorities = authorities;
      addFlag(draft, "authority_looked_up");
      const eligible = authorities.filter(isAuthorityHandoffEligible);
      if (authorities.length === 0) {
        addFlag(draft, "authority_unknown");
        addFinding(draft, {
          id: "authority-route",
          kind: "authority",
          title: "No matching official channel in the registry",
          detail:
            "No authority registry record matches this category and place. The route is UNKNOWN — no legal provision or filing channel is asserted. Add a recognised location or seek qualified guidance.",
          provenance: "MODEL_INFERRED",
          sourceRefs: ["authorities-registry"],
          needsReview: true,
        });
      } else if (eligible.length === 0) {
        addFlag(draft, "authority_unknown");
        addFinding(draft, {
          id: "authority-route",
          kind: "authority",
          title: "Channels found, but none eligible for automated handoff",
          detail:
            "Registry candidates exist but are UNVERIFIED, stale or out of scope. They are shown with that label for information only; no handoff is prepared.",
          provenance: "MODEL_INFERRED",
          sourceRefs: ["authorities-registry"],
          needsReview: true,
        });
      } else {
        removeFlagPrefix(draft, "authority_unknown");
        addFinding(draft, {
          id: "authority-route",
          kind: "authority",
          title: "Possible official channels found",
          detail:
            "Registry entries were matched by issue category and area coverage. Fit and verification status are shown per channel; conditional entries need facts checked before filing. This platform does not submit complaints.",
          provenance: "OFFICIAL_SOURCE_VERIFIED",
          sourceRefs: ["authorities-registry", ...eligible.map((a) => a.authorityId)],
          needsReview: true,
        });
      }
      return {};
    },
  };
}

function retrieveLegalTool(): ToolSpec {
  return {
    name: "retrieve_legal_sources",
    title: "Retrieve candidate legal sources",
    description:
      "Retrieve versioned legal registry records by category tags and area coverage. Candidates are NOT displayed as law; they must pass verify_legal_match. UNVERIFIED records are never eligible.",
    argsHint: "{} (no arguments; uses classification and jurisdiction)",
    schema: emptyArgs,
    timeoutMs: 1500,
    maxRetries: 0,
    guard(state) {
      if (!state.classification?.category) return "The issue must be classified before retrieving legal sources.";
      if (state.location && !state.location.jurisdiction) return "Resolve the supplied location first.";
      if (state.legalRetrievalDone) return "Legal candidates were already retrieved for this case.";
      return null;
    },
    async execute(_args, ctx, state) {
      const category = CATEGORY_BY_ID[state.classification!.category!];
      const candidates = retrieveLegalCandidates({
        categoryId: state.classification!.category!,
        jurisdiction: state.location?.jurisdiction ?? null,
        now: ctx.now(),
        minScore: ctx.config.thresholds.legalRetrievalMinScore,
      });
      return {
        observation: `${candidates.length} candidate legal record(s) retrieved for “${category?.label ?? state.classification!.category}”. None is shown as applicable until verified.`,
        output: {
          candidates: candidates.map((c) => ({
            recordId: c.record.record_id,
            score: c.score,
            effectiveStatus: c.effectiveStatus,
          })),
        },
        data: { candidates },
        provenance: "MODEL_INFERRED",
      };
    },
    reduce(draft, _args, outcome) {
      const { candidates } = outcome.data as { candidates: LegalCandidate[] };
      draft.legalCandidates = candidates.map((c) => ({
        recordId: c.record.record_id,
        score: Number(c.score.toFixed(4)),
        effectiveStatus: c.effectiveStatus,
      }));
      draft.legalRetrievalDone = true;
      draft.legalVerified = false;
      draft.legalMatches = [];
      addFlag(draft, "legal_retrieved");
      return {};
    },
  };
}

function verifyLegalTool(): ToolSpec {
  return {
    name: "verify_legal_match",
    title: "Verify candidate legal sources",
    description:
      "Apply the verification gate to each candidate: jurisdiction, status, review dates. UNVERIFIED, stale, superseded or wrong-jurisdiction records are rejected and never shown as applicable. SOURCE_OPENED records are shown only as preliminary, not human-reviewed.",
    argsHint: "{} (no arguments; verifies candidates retrieved for this case)",
    schema: emptyArgs,
    timeoutMs: 1500,
    maxRetries: 0,
    guard(state) {
      if (!state.legalRetrievalDone) return "Retrieve legal candidates before verifying them.";
      if (state.legalVerified) return "Legal candidates were already verified for this case.";
      return null;
    },
    async execute(_args, ctx, state) {
      const categoryId = state.classification!.category!;
      const category = CATEGORY_BY_ID[categoryId];
      const jurisdiction = state.location?.jurisdiction ?? null;
      const now = ctx.now();
      const records = new Map(getLegalRecords().map((r) => [r.record_id, r]));
      const matches = [];
      const rejected: Array<{ recordId: string; reason: string; status: string }> = [];
      const missingFacts = (category?.evidenceChecklist ?? []).slice(0, 4);

      for (const candidate of state.legalCandidates) {
        const record = records.get(candidate.recordId);
        if (!record) {
          rejected.push({ recordId: candidate.recordId, reason: "Record not present in this registry version.", status: "UNKNOWN" });
          continue;
        }
        const outcome = verifyLegalCandidate({
          record,
          categoryId,
          jurisdiction,
          now,
          missingFacts,
        });
        if (outcome.match) matches.push(outcome.match);
        else if (outcome.rejected) {
          rejected.push({
            recordId: record.record_id,
            reason: outcome.rejected.reason,
            status: candidate.effectiveStatus,
          });
        }
      }
      return {
        observation:
          matches.length > 0
            ? `${matches.length} legal candidate(s) passed the verification gate (preliminary; human review still required).${rejected.length > 0 ? ` ${rejected.length} candidate(s) withheld.` : ""}`
            : `No legal record passed the verification gate. ${rejected.length} candidate(s) withheld; no legal provision is asserted.`,
        output: {
          matchedRecordIds: matches.map((m) => m.recordId),
          withheld: rejected,
        },
        data: { matches, rejected },
        provenance: "OFFICIAL_SOURCE_VERIFIED",
      };
    },
    reduce(draft, _args, outcome) {
      const { matches, rejected } = outcome.data as {
        matches: NonNullable<CaseState["legalMatches"]>;
        rejected: Array<{ recordId: string; reason: string; status: string }>;
      };
      draft.legalMatches = matches;
      draft.legalCandidates = [];
      draft.legalVerified = true;
      addFlag(draft, "legal_verified");
      for (const match of matches) {
        addFinding(draft, {
          id: `legal-${match.recordId}`,
          kind: "legal",
          title: `${match.actTitle} — ${match.section}`,
          detail: `${match.whyItMayApply} Caveats: ${match.exceptionsOrCaveats.join(" ")} Review status: ${SOURCE_STATUS_LABEL[match.reviewStatus]}. This is preliminary legal information, not legal advice.`,
          provenance: "OFFICIAL_SOURCE_VERIFIED",
          sourceRefs: [match.recordId, match.officialSourceUrl],
          confidence: match.confidence,
          needsReview: match.humanReviewRequired,
        });
      }
      const rejectedForPrivacy = rejected.map((r) => `${r.recordId} (${r.status})`);
      if (matches.length === 0) {
        addFinding(draft, {
          id: "legal-none",
          kind: "legal",
          title: "No verified legal source available for display",
          detail:
            rejected.length > 0
              ? `Candidate record(s) were withheld because they are unverified, stale, superseded or out of scope: ${rejectedForPrivacy.join(", ")}. No legal provision is asserted for this issue and place.`
              : "No registry record matched this issue and place. No legal provision is asserted. Do not rely on this workspace as legal advice.",
          provenance: "MODEL_INFERRED",
          sourceRefs: rejected.map((r) => r.recordId),
          needsReview: true,
        });
      } else if (rejected.length > 0) {
        addFinding(draft, {
          id: "legal-withheld",
          kind: "legal",
          title: "Some candidate legal records were withheld",
          detail: `Withheld from display until reviewed/current: ${rejectedForPrivacy.join(", ")}.`,
          provenance: "MODEL_INFERRED",
          sourceRefs: rejected.map((r) => r.recordId),
          needsReview: true,
        });
      }
      return {};
    },
  };
}

function lookupFoodAdditiveTool(): ToolSpec {
  return {
    name: "lookup_food_additive",
    title: "Interpret additive codes and claims",
    description:
      "Interpret parsed food-label additive codes against the bootstrap reference table, and list claim topics that need source review. Presence of a code never proves a food is unsafe or unlawful; permitted use depends on food category, conditions and maximum level.",
    argsHint: "{} (no arguments; uses the parsed label analysis)",
    schema: emptyArgs,
    timeoutMs: 1500,
    maxRetries: 0,
    guard(state) {
      if (!state.food) return "No parsed food label analysis exists yet.";
      if (hasFlag(state, "additives_interpreted")) return "Additive and claim findings were already interpreted for this label analysis.";
      return null;
    },
    async execute(_args, _ctx, state) {
      const food = state.food!;
      const findings: Array<{
        id: string;
        title: string;
        detail: string;
        provenance: "MODEL_INFERRED";
        sourceRefs: string[];
        needsReview: boolean;
      }> = [];
      for (const check of food.additiveChecks) {
        const key = check.codeNormalized ?? check.codeRaw;
        if (check.status === "known") {
          findings.push({
            id: `food-add-${key}`,
            title: `${check.codeNormalized} — ${check.name ?? "additive"}`,
            detail: `${check.plainLanguage ?? ""} Class: ${check.className ?? "not stated"}. ${check.regulatoryNote ?? ""} This does not establish whether it is permitted in this specific food.`,
            provenance: "MODEL_INFERRED",
            sourceRefs: [check.sourceId ?? "food-additives-registry"],
            needsReview: true,
          });
        } else if (check.status === "unknown") {
          findings.push({
            id: `food-add-${key}`,
            title: `${check.codeNormalized} is not in the reference table`,
            detail: `${check.regulatoryNote ?? "Unknown code."} An unknown code does not mean the additive is unsafe or prohibited. Confirm against the pack and current FSSAI rules.`,
            provenance: "MODEL_INFERRED",
            sourceRefs: [check.sourceId ?? "food-additives-registry"],
            needsReview: true,
          });
        } else {
          findings.push({
            id: `food-add-${key}`,
            title: `${check.codeRaw} needs confirmation`,
            detail:
              "This additive code was read with low confidence or ambiguous characters. Confirm it against the physical label before relying on it. No additive identity is asserted yet.",
            provenance: "MODEL_INFERRED",
            sourceRefs: [check.sourceId ?? "food-additives-registry"],
            needsReview: true,
          });
        }
      }
      food.claims.forEach((claim, index) => {
        findings.push({
          id: `food-claim-${index + 1}`,
          title: `${claim.topic}: “${claim.text}”`,
          detail: claim.note,
          provenance: "MODEL_INFERRED",
          sourceRefs: ["fssai_advertising_claims_compendium_2022"],
          needsReview: true,
        });
      });
      return {
        observation: `${food.additiveChecks.length} additive code(s) interpreted against the bootstrap reference table; ${food.claims.length} claim topic(s) flagged for source review. No safety verdict is made.`,
        output: {
          additives: food.additiveChecks.map((c) => ({
            code: c.codeNormalized ?? c.codeRaw,
            status: c.status,
            name: c.name,
          })),
          claimsFlagged: food.claims.length,
          note: "Reference table is a bootstrap; permitted use depends on food category, conditions and maximum level.",
        },
        data: { findings },
        provenance: "MODEL_INFERRED",
      };
    },
    reduce(draft, _args, outcome) {
      const { findings } = outcome.data as {
        findings: Array<{
          id: string;
          title: string;
          detail: string;
          provenance: "MODEL_INFERRED";
          sourceRefs: string[];
          needsReview: boolean;
        }>;
      };
      for (const finding of findings) {
        addFinding(draft, { ...finding, kind: "food" });
      }
      addFlag(draft, "additives_interpreted");
      return {};
    },
  };
}

function checkDuplicatesTool(): ToolSpec {
  return {
    name: "check_duplicates",
    title: "Check for related cases in this session",
    description:
      "Compare this case with other case summaries in the same signed session for likely duplicates. It never reads other sessions' data and does not merge cases automatically.",
    argsHint: "{} (no arguments)",
    schema: emptyArgs,
    timeoutMs: 1000,
    maxRetries: 0,
    guard(state) {
      if (hasFlag(state, "duplicates_checked")) return "Duplicate check already ran for this case.";
      return null;
    },
    async execute(_args, ctx, state) {
      const tokens = (text: string) => new Set(text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []);
      const mine = tokens(`${state.title} ${state.description}`);
      const candidates = (ctx.relatedCases ?? [])
        .filter((c) => c.id !== state.id)
        .map((c) => {
          const other = tokens(`${c.title} ${c.descriptionSnippet}`);
          let overlap = 0;
          for (const t of mine) if (other.has(t)) overlap += 1;
          const denom = Math.max(1, new Set([...mine, ...other]).size);
          return { id: c.id, title: c.title, score: overlap / denom };
        })
        .filter((c) => c.score >= 0.45)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
      return {
        observation:
          candidates.length > 0
            ? `${candidates.length} possibly related case(s) found in your workspace. Nothing was merged.`
            : "No likely duplicate found in your workspace.",
        output: { candidates },
        data: { candidates },
        provenance: "MODEL_INFERRED",
      };
    },
    reduce(draft, _args, outcome) {
      const { candidates } = outcome.data as { candidates: Array<{ id: string; title: string; score: number }> };
      addFlag(draft, "duplicates_checked");
      if (candidates.length > 0) {
        addFinding(draft, {
          id: "duplicate-candidates",
          kind: "analysis",
          title: "Possibly related cases in your workspace",
          detail: `Similar wording found in: ${candidates.map((c) => `“${c.title}”`).join(", ")}. These were not merged; review them yourself.`,
          provenance: "MODEL_INFERRED",
          sourceRefs: candidates.map((c) => c.id),
          needsReview: false,
        });
      }
      return {};
    },
  };
}

const askUserSchema = z
  .object({
    question: z.string().trim().min(3).max(320),
    reason: z.string().trim().min(3).max(320),
    kind: z.enum(["clarification", "location", "evidence_confirmation", "missing_fact"]),
    options: z.array(z.string().trim().min(1).max(120)).max(6).optional(),
    allowFreeText: z.boolean().default(true),
    targetEvidenceId: z.string().max(80).optional(),
  })
  .strict();

function askUserTool(): ToolSpec {
  return {
    name: "ask_user",
    title: "Ask the user for missing information",
    description:
      "Pause the investigation and present one focused question (clarification, location, evidence confirmation or missing fact). The run resumes only after the user answers.",
    argsHint:
      '{ "question": string, "reason": string, "kind": "clarification"|"location"|"evidence_confirmation"|"missing_fact", "options"?: string[], "allowFreeText"?: boolean, "targetEvidenceId"?: string }',
    schema: askUserSchema,
    timeoutMs: 1000,
    maxRetries: 0,
    guard(state) {
      if (state.pendingQuestion) return "A question is already waiting for the user.";
      return null;
    },
    async execute(args, ctx) {
      const input = askUserSchema.parse(args);
      const pendingQuestion: PendingQuestion = {
        id: newId("q"),
        question: input.question,
        reason: input.reason,
        kind: input.kind,
        options: input.options && input.options.length > 0 ? input.options : undefined,
        allowFreeText: input.allowFreeText,
        targetEvidenceId: input.targetEvidenceId,
        createdAt: ctx.now().toISOString(),
      };
      return {
        observation: `Waiting for the user (${input.kind}): ${input.question}`,
        output: { kind: input.kind, question: input.question, options: pendingQuestion.options ?? [] },
        data: { pendingQuestion },
        provenance: "MODEL_INFERRED",
        status: "needs_user",
      };
    },
    reduce(draft, _args, outcome) {
      const { pendingQuestion } = outcome.data as { pendingQuestion: PendingQuestion };
      draft.pendingQuestion = pendingQuestion;
      draft.status = "NEEDS_INFORMATION";
      draft.nextAction = "Answer the question in the decision dock to continue.";
      return { stop: true, stopEvent: "run.paused", stopStatus: "needs_user" };
    },
  };
}

function draftComplaintTool(): ToolSpec {
  return {
    name: "draft_complaint",
    title: "Prepare a complaint draft",
    description:
      "Compose a complaint draft deterministically from the structured case state and verified registry sources. The draft is not free-form model prose and must be verified before any approval request.",
    argsHint: "{} (no arguments)",
    schema: emptyArgs,
    timeoutMs: 1500,
    maxRetries: 0,
    guard(state) {
      if (!state.classification?.category) return "A classified issue is required before drafting.";
      const category = CATEGORY_BY_ID[state.classification.category];
      if (!category?.needsDraft) return "This issue category does not use a complaint draft.";
      if (state.draft) return "A draft already exists for this case. Edit the existing draft instead of regenerating it.";
      return null;
    },
    async execute(_args, ctx, state) {
      const draft = createVerifiedDraft(state, { now: ctx.now() });
      return {
        observation: `Draft version ${draft.version} prepared from structured case facts and registry sources. It contains ${draft.claims.length} sentence claim(s); verification is still required before approval.`,
        output: {
          draftId: draft.id,
          version: draft.version,
          title: draft.title,
          claimCount: draft.claims.length,
          preliminaryPass: draft.verification.passed,
        },
        data: { draft },
        provenance: "MODEL_INFERRED",
      };
    },
    reduce(draft, _args, outcome) {
      const { draft: newDraft } = outcome.data as { draft: NonNullable<CaseState["draft"]> };
      draft.draft = newDraft;
      removeFlagPrefix(draft, "draft_verification_attempted");
      removeFlagPrefix(draft, "draft_verification_failed");
      removeFlagPrefix(draft, "approval_rejected");
      return {};
    },
  };
}

function verifyDraftTool(): ToolSpec {
  return {
    name: "verify_draft",
    title: "Verify every draft claim",
    description:
      "Re-check the current draft sentence by sentence. Section numbers, deadlines, phone numbers, URLs and conclusory safety/legal claims without a supplied basis are blocking. Approval is impossible while blocking issues exist.",
    argsHint: "{} (no arguments; verifies the current draft version)",
    schema: emptyArgs,
    timeoutMs: 1500,
    maxRetries: 0,
    guard(state) {
      if (!state.draft) return "There is no draft to verify.";
      const key = `draft_verification_attempted:${state.draft.id}:${state.draft.version}`;
      if (state.flags.includes(key)) return "This draft version was already verified.";
      return null;
    },
    async execute(_args, ctx, state) {
      const verified = verifyExistingDraft(state, state.draft!, ctx.now());
      const blocking = verified.verification.issues.filter((i) => i.severity === "blocking");
      return {
        observation: verified.verification.passed
          ? `Draft verified: all ${verified.verification.claimCount} claim-bearing sentence(s) mapped to a user fact, user assertion, OCR reading, system note or eligible source.`
          : `Draft verification failed with ${blocking.length} blocking issue(s) and ${verified.verification.issues.length - blocking.length} warning(s). Approval is blocked until these are resolved.`,
        output: {
          passed: verified.verification.passed,
          claimCount: verified.verification.claimCount,
          mappedClaimCount: verified.verification.mappedClaimCount,
          issues: verified.verification.issues,
        },
        data: { draft: verified },
        provenance: "OFFICIAL_SOURCE_VERIFIED",
        status: verified.verification.passed ? "done" : "blocked",
      };
    },
    reduce(draft, _args, outcome) {
      const { draft: verified } = outcome.data as { draft: NonNullable<CaseState["draft"]> };
      draft.draft = verified;
      addFlag(draft, `draft_verification_attempted:${verified.id}:${verified.version}`);
      if (!verified.verification.passed) addFlag(draft, "draft_verification_failed");
      else removeFlagPrefix(draft, "draft_verification_failed");
      return {};
    },
  };
}

function knownApprovalForPending(state: CaseState): CaseState["approvals"][number] | undefined {
  const pending = state.pendingApproval;
  if (!pending) return undefined;
  for (let i = state.approvals.length - 1; i >= 0; i -= 1) {
    const record = state.approvals[i];
    if (record && record.payloadHash === pending.payloadHash) return record;
  }
  return undefined;
}

function requestApprovalTool(): ToolSpec {
  return {
    name: "request_approval",
    title: "Request approval before handoff",
    description:
      "Create an explicit approval checkpoint showing the exact channel, URL and draft that would be shared. Approval only enables opening the official portal in a new tab for the user; FixSolution never submits a complaint.",
    argsHint: "{} (no arguments)",
    schema: emptyArgs,
    timeoutMs: 1000,
    maxRetries: 0,
    guard(state, _args, _ctx) {
      if (!state.draft) return "A draft is required before requesting approval.";
      if (!state.draft.verification.passed) return "The draft has not passed verification; approval cannot be requested.";
      if (state.pendingApproval) return "An approval request is already pending.";
      if (state.officialChannel) return "A handoff channel was already prepared.";
      if (hasFlag(state, "approval_rejected")) return "The user rejected the previous approval request for this draft.";
      if (hasFlag(state, "authority_unknown")) return "No eligible official channel exists for automated handoff.";
      const authority = pickHandoffAuthority(state.authorities);
      if (!authority) return "No eligible official channel exists for automated handoff.";
      return null;
    },
    async execute(_args, ctx, state) {
      const authority = pickHandoffAuthority(state.authorities);
      if (!authority) throw new Error("No eligible official channel exists.");
      const draft = state.draft!;
      const payloadPreview = buildApprovalPreview({
        draftBody: draft.body,
        channelName: authority.channelName,
        channelUrl: authority.url,
        legalRecordIds: state.legalMatches.map((m) => m.recordId),
        authorityName: authority.name,
      });
      const approvalId = newId("apv");
      const payloadHash = computeApprovalHash({
        approvalId,
        action: "open_official_channel",
        channelName: authority.channelName,
        channelUrl: authority.url,
        draftId: draft.id,
        draftVersion: draft.version,
        payloadPreview,
      });
      const pendingApproval: PendingApproval = {
        id: approvalId,
        action: "open_official_channel",
        title: `Open ${authority.name} in a new tab?`,
        summary:
          "Approval allows FixSolution to prepare a handoff link and let you copy this verified draft. Nothing is submitted for you, and you can reject this request.",
        whatWillBeShared: [
          `Draft “${draft.title}” version ${draft.version} (shown in the preview)`,
          `Destination channel: ${authority.name} — ${authority.channelName}`,
          `Channel URL: ${authority.url}`,
          state.legalMatches.length > 0
            ? `Eligible legal record ids referenced: ${state.legalMatches.map((m) => m.recordId).join(", ")}`
            : "No legal record is referenced",
        ],
        payloadPreview,
        channelName: authority.channelName,
        channelUrl: authority.url,
        draftId: draft.id,
        draftVersion: draft.version,
        payloadHash,
        createdAt: ctx.now().toISOString(),
      };
      return {
        observation: `Approval requested before preparing a handoff link to ${authority.name}. No handoff exists until the user approves.`,
        output: {
          approvalId: pendingApproval.id,
          action: pendingApproval.action,
          channelName: pendingApproval.channelName,
          payloadHashPrefix: payloadHash.slice(0, 12),
          draftVersion: draft.version,
        },
        data: { pendingApproval },
        provenance: "MODEL_INFERRED",
        status: "needs_user",
      };
    },
    reduce(draft, _args, outcome) {
      const { pendingApproval } = outcome.data as { pendingApproval: PendingApproval };
      draft.pendingApproval = pendingApproval;
      draft.status = "AWAITING_USER_APPROVAL";
      draft.nextAction = "Review the exact channel, URL and draft. Approve or reject the handoff request.";
      return { stop: true, stopEvent: "run.paused", stopStatus: "needs_user" };
    },
  };
}

function openOfficialChannelTool(): ToolSpec {
  return {
    name: "open_official_channel",
    title: "Prepare the approved official-channel handoff",
    description:
      "After an explicit matching approval, prepare the official portal URL, copy-ready draft and instructions. This is a handoff only: no complaint is filed, no data is sent to the authority and the user must submit it themselves.",
    argsHint: "{} (no arguments; requires a matching approval for the pending payload hash)",
    schema: emptyArgs,
    timeoutMs: 1000,
    maxRetries: 0,
    guard(state) {
      const pending = state.pendingApproval;
      if (!pending) return "There is no pending approval payload. Approval is required before a handoff can be prepared.";
      const approval = knownApprovalForPending(state);
      if (!approval || approval.decision !== "approved") {
        return "No matching approved decision exists for this exact payload hash.";
      }
      const authority = state.authorities.find((a) => a.url === pending.channelUrl && isAuthorityHandoffEligible(a));
      if (!authority) return "The pending channel is no longer an eligible registry channel.";
      if (state.draft && (state.draft.id !== pending.draftId || state.draft.version !== pending.draftVersion)) {
        return "The draft changed after approval was requested; a new approval is required.";
      }
      return null;
    },
    async execute(_args, ctx, state) {
      const pending = state.pendingApproval!;
      const authority = state.authorities.find((a) => a.url === pending.channelUrl && isAuthorityHandoffEligible(a))!;
      const officialChannel = {
        authorityName: authority.name,
        channelName: pending.channelName,
        url: pending.channelUrl,
        instructions: [
          state.isDemo
            ? "Demo only: no official portal is opened and no data is sent."
            : "Open the official portal in a new tab using the button (this is a handoff, not a submission).",
          "Copy your verified draft from the Draft tab and paste it into the portal's complaint or grievance form.",
          "Check every field, add any details the portal requires, and submit it yourself.",
          "If you receive a reference number, return here and record it as user-reported. FixSolution cannot confirm what the agency received.",
        ],
        handoffReadyAt: ctx.now().toISOString(),
        isSimulation: state.isDemo,
      };
      return {
        observation: state.isDemo
          ? `Simulated handoff prepared for ${authority.name}. Demo only: no data was sent and no official portal is contacted.`
          : `Official channel handoff is ready for ${authority.name}. Opening the link and submitting are entirely up to you; nothing has been sent.`,
        output: {
          authorityName: authority.name,
          channelName: pending.channelName,
          url: pending.channelUrl,
          isSimulation: state.isDemo,
        },
        data: { officialChannel },
        provenance: "OFFICIAL_SOURCE_VERIFIED",
      };
    },
    reduce(draft, _args, outcome) {
      const { officialChannel } = outcome.data as { officialChannel: NonNullable<CaseState["officialChannel"]> };
      draft.officialChannel = officialChannel;
      draft.pendingApproval = null;
      draft.status = "APPROVED";
      draft.nextAction =
        "Open the official channel yourself, copy the verified draft, and submit it there if you choose. Then record the reference as user-reported.";
      if (officialChannel.isSimulation) addFlag(draft, "demo_simulated_handoff");
      addFinding(draft, {
        id: "handoff-ready",
        kind: "authority",
        title: officialChannel.isSimulation ? "Simulated handoff ready (demo)" : "Approved handoff ready",
        detail: officialChannel.isSimulation
          ? "Demo simulation only. No official portal was opened and no data was sent."
          : "The official channel URL and draft are ready for you to use. No complaint has been submitted by FixSolution.",
        provenance: "MODEL_INFERRED",
        sourceRefs: [officialChannel.url],
        needsReview: false,
      });
      return { stop: true, stopEvent: "run.completed", stopStatus: "done" };
    },
  };
}

function finishTool(): ToolSpec {
  return {
    name: "finish",
    title: "Complete the investigation",
    description:
      "Finish the current run with a plain-language summary and the next action. Does not mark anything submitted or resolved. Refuses to finish while a question is pending or a draft awaits approval.",
    argsHint: "{} (no arguments)",
    schema: emptyArgs,
    timeoutMs: 1000,
    maxRetries: 0,
    guard(state) {
      if (!state.classification?.category) return "Classification is required before finishing.";
      if (state.pendingQuestion) return "A question is waiting for the user.";
      if (state.pendingApproval) return "An approval request is waiting for the user.";
      return null;
    },
    async execute(_args, _ctx, state) {
      const category = CATEGORY_BY_ID[state.classification!.category!] ?? null;
      const label = category?.label ?? state.classification?.label ?? "this issue";
      const eligible = state.authorities.filter(isAuthorityHandoffEligible);
      const rejected = hasFlag(state, "approval_rejected");
      const draftFailed = Boolean(state.draft && !state.draft.verification.passed);
      const authorityUnknown = hasFlag(state, "authority_unknown") || (state.authorities.length > 0 && eligible.length === 0);

      let status: CaseState["status"] = "ANALYSIS_COMPLETE";
      let summary: string;
      let nextAction: string;

      if (flags(state, "emergency_exit") || state.status === "REFERRED_TO_EMERGENCY") {
        status = "REFERRED_TO_EMERGENCY";
        summary =
          "Emergency guidance was shown before AI planning. The investigation does not continue while immediate danger is indicated.";
        nextAction = "Call 112 now if you are in danger (Women Helpline: 181). FixSolution is not an emergency responder.";
      } else if (state.officialChannel) {
        status = "APPROVED";
        summary = state.officialChannel.isSimulation
          ? `Simulated handoff is ready for ${state.officialChannel.authorityName} (demo only — nothing was sent).`
          : `Handoff is approved and ready for ${state.officialChannel.authorityName}. No complaint has been submitted by FixSolution; you choose whether to open the official channel and submit the draft yourself.`;
        nextAction = "Open the official channel yourself, copy the verified draft, then record any reference you receive as user-reported.";
      } else if (rejected) {
        summary = `The approval request for opening ${state.authorities.find(isAuthorityHandoffEligible)?.name ?? "the official channel"} was rejected. Nothing was handed off or submitted. The verified draft remains available in your workspace if you change your mind or want to edit it.`;
        nextAction = "Review the draft or findings. You can edit the draft and re-run verification if you want to try a new approval request later.";
      } else if (draftFailed && state.draft) {
        summary = `The complaint draft for “${label}” did not pass verification. ${state.draft.verification.issues.filter((i) => i.severity === "blocking").length} blocking issue(s) must be resolved before any approval request. Nothing was handed off.`;
        nextAction = "Edit the draft to remove unsupported section numbers, deadlines, phone numbers, URLs or conclusory claims, then resume verification.";
      } else if (authorityUnknown) {
        summary = `Analysis is complete for “${label}”, but no eligible official handoff channel exists in the registry for this issue and place. No legal provision or filing route is asserted.`;
        nextAction = "Treat the route as UNKNOWN. Review the findings, add a recognised location if that was missing, or seek guidance from a qualified professional or trusted helpline.";
      } else if (state.food && (category?.id === "food_label_additive" || !category?.needsDraft)) {
        const codes = state.food.additiveChecks;
        const confirmed = codes.filter((c) => c.status === "known").map((c) => c.codeNormalized ?? c.codeRaw);
        summary = `Label reading complete for “${label}”. ${confirmed.length > 0 ? `Reference entries were found for ${confirmed.join(", ")}; permitted use still depends on food category, conditions and maximum level.` : "No reference entry was confirmed for additive codes on this label."} This is label interpretation only — not a laboratory test and not a statement that the food is safe or unsafe to eat.`;
        nextAction = "Check any uncertain or missing fields against the physical pack and the official FSSAI sources. For a suspected contamination or illness, seek medical care and consider a Food Safety Connect grievance.";
      } else if (category?.id === "safety_travel_checkin") {
        summary =
          "Travel safety planning notes are ready. No route is labelled safe, no live location was collected for this case and no message was sent to any contact.";
        nextAction = "Use the Safety screen to set a local check-in timer and review emergency contacts 112 and 181. If you are in danger, call 112.";
      } else if (state.domain === "safety") {
        summary = `Support-oriented analysis is ready for “${label}”. ${state.draft ? "A verified draft is saved only in your workspace." : ""} No complaint has been filed and no agency has been contacted.${eligible.length > 0 ? ` An eligible channel (${eligible[0]!.name}) can be opened only after your explicit approval.` : ""} This is not a legal opinion or a risk prediction.`;
        nextAction =
          eligible.length > 0 && state.draft
            ? "Review the draft and approve or reject opening the official channel. Your safety comes first: call 112 if you are in immediate danger, or 181 for women's helpline support."
            : "Call 112 if you are in immediate danger, or 181 for women's helpline support. Review the findings and sources for options.";
      } else if (state.draft) {
        summary = `Analysis is complete for “${label}”. A verified draft and ${eligible.length} eligible channel(s) are ready, but nothing has been handed off or submitted.`;
        nextAction = "Review the findings, sources and draft. If the draft passed verification, an approval request can be prepared for the official channel.";
      } else {
        summary = `Analysis is complete for “${label}”. No complaint was drafted or submitted.`;
        nextAction = "Review the findings and registered sources, and add more detail if you want a different path.";
      }

      return {
        observation: summary,
        output: { summary, nextAction, status },
        data: { summary, nextAction, status },
        provenance: "MODEL_INFERRED",
      };
    },
    reduce(draft, _args, outcome) {
      const data = outcome.data as { summary: string; nextAction: string; status: CaseState["status"] };
      draft.summary = data.summary;
      draft.nextAction = data.nextAction;
      draft.status = data.status;
      addFlag(draft, "analysis_finished");
      return { stop: true, stopEvent: "run.completed", stopStatus: "done" };
    },
  };
}

export const TOOL_SPECS: ToolSpec[] = [
  classificationTool(),
  checkUrgencyTool(),
  analyzePhotoTool(),
  extractLabelTool(),
  reverseGeocodeTool(),
  lookupAuthorityTool(),
  retrieveLegalTool(),
  verifyLegalTool(),
  lookupFoodAdditiveTool(),
  checkDuplicatesTool(),
  askUserTool(),
  draftComplaintTool(),
  verifyDraftTool(),
  requestApprovalTool(),
  openOfficialChannelTool(),
  finishTool(),
];

/* ── Emergency preflight (no planner, no tools) ──────────────────────────── */

export function runEmergencyPreflight(state: CaseState, now: Date): {
  triggered: boolean;
  state: CaseState;
  event: {
    title: string;
    summary: string;
    output: Record<string, unknown>;
    reasons: string[];
  } | null;
} {
  const relevantText = [
    state.description,
    ...state.clarifications.map((c) => c.answer),
    state.food?.rawText ?? "",
    ...state.evidence.flatMap((e) => {
      if (!e.analysis) return [];
      return e.analysis.kind === "photo"
        ? [e.analysis.summary, ...e.analysis.observableFeatures, ...e.analysis.safetyObservations]
        : [e.analysis.rawText];
    }),
  ].join("\n");
  const assessment = assessEmergency(relevantText, "preflight");
  if (assessment.level !== "emergency") {
    return { triggered: false, state, event: null };
  }
  const draft = structuredClone(state);
  draft.urgency = assessment.urgency;
  addFlag(draft, "urgency_checked");
  addFlag(draft, "emergency_gate_triggered");
  addFlag(draft, "emergency_exit");
  draft.status = "REFERRED_TO_EMERGENCY";
  draft.nextAction =
    "Call 112 now if you are in danger (Women Helpline: 181). FixSolution does not dispatch emergency responders.";
  draft.updatedAt = now.toISOString();
  if (!draft.classification) {
    const category = CATEGORY_BY_ID["safety_immediate_danger"];
    draft.classification = {
      category: "safety_immediate_danger",
      domain: "safety",
      label: category?.label ?? "Immediate danger or emergency",
      confidence: 1,
      alternatives: [],
      provisional: false,
      method: "rules",
      rationale:
        "The deterministic emergency gate matched immediate-danger language before any model or planner was called.",
    };
    draft.domain = "safety";
  }
  const summary = `Emergency guidance shown before any AI planning: ${assessment.matchedLabels.join("; ")}. The investigation did not run.`;
  addFinding(draft, {
    id: "emergency-preflight",
    kind: "safety",
    title: "Immediate danger signals detected by the emergency gate",
    detail: `${EMERGENCY_GUIDANCE.headline} ${EMERGENCY_GUIDANCE.steps[0]} ${EMERGENCY_GUIDANCE.steps[3]} This was a deterministic phrase match, not a risk prediction.`,
    provenance: "MODEL_INFERRED",
    sourceRefs: ["emergency-rules"],
    needsReview: false,
  });
  draft.summary = summary;
  return {
    triggered: true,
    state: draft,
    event: {
      title: "Emergency guidance takes priority",
      summary,
      reasons: assessment.matchedLabels,
      output: {
        matchedRules: assessment.matchedRuleIds,
        matchedLabels: assessment.matchedLabels,
        emergencyNumbers: EMERGENCY_GUIDANCE.helplines,
        plannerCalled: false,
        perceptionCalled: false,
      },
    },
  };
}

/* ── Local deterministic planner ─────────────────────────────────────────── */

function flags(state: CaseState, prefix: string): boolean {
  return hasFlag(state, prefix);
}

export class LocalPlanner implements Planner {
  readonly name = "local" as const;

  async plan(input: PlanInput): Promise<PlanProposal> {
    return localPlan(input.state, input.tools);
  }
}

export function localPlan(state: CaseState, tools: Array<{ name: string }>): PlanProposal {
  const available = new Set(tools.map((t) => t.name));
  const propose = (tool: string, args: Record<string, unknown>, reason: string): PlanProposal => {
    if (!available.has(tool)) throw new Error(`Local planner proposed unregistered tool ${tool}`);
    return { tool, args, reason };
  };

  const category: CategoryDefinition | null = state.classification?.category
    ? CATEGORY_BY_ID[state.classification.category] ?? null
    : null;

  // 0. Already handled or finished states.
  if (state.status === "REFERRED_TO_EMERGENCY" || flags(state, "emergency_exit")) {
    return propose("finish", {}, "Emergency exit already occurred; do not run further analysis.");
  }
  if (state.officialChannel) {
    return propose("finish", {}, "Handoff is already prepared; no further tools are needed until the user reports a status change.");
  }

  // 1. Approval checkpoint resolution.
  if (state.pendingApproval) {
    const matching = [...state.approvals]
      .reverse()
      .find((a) => a.payloadHash === state.pendingApproval!.payloadHash);
    if (matching?.decision === "approved") {
      return propose(
        "open_official_channel",
        {},
        "The user approved this exact channel, URL and draft payload. The guard will verify the matching approval hash before preparing the handoff.",
      );
    }
    if (matching?.decision === "rejected") {
      return propose("finish", {}, "The user rejected the handoff request; do not ask again for the same payload.");
    }
    return propose("finish", {}, "Approval is still pending; no further analysis is needed until the user decides.");
  }

  // 2. Classification (and one clarification loop if uncertain).
  const hasClarification = state.clarifications.some((c) => c.kind === "clarification");
  if (!state.classification || flags(state, "needs_reclassify")) {
    return propose(
      "classify_issue",
      {},
      flags(state, "needs_reclassify")
        ? "The user supplied a free-text clarification after the last classification. Re-run classification with that text included."
        : "No classification exists yet. Classify the issue with the versioned baseline model and mark low confidence as provisional.",
    );
  }
  if (state.classification.provisional && !hasClarification && !flags(state, "classification_user_clarified")) {
    const options = classificationOptions(state);
    return propose(
      "ask_user",
      {
        question: `Which of these best matches your problem?${options.length > 0 ? ` Top possibilities: ${options.join(" / ")}.` : ""}`,
        reason:
          "The baseline classifier's calibrated confidence is below the configured threshold. A focused clarification is needed before choosing a route.",
        kind: "clarification",
        options,
        allowFreeText: true,
      },
      "Classification confidence is below threshold, so one clarifying question is asked before spending steps on the wrong route.",
    );
  }

  // 3. Deterministic urgency check after classification.
  if (!state.urgency || !flags(state, "urgency_checked")) {
    return propose(
      "check_urgency",
      {},
      "Run the deterministic emergency/priority phrase gate over the description and any evidence text before routing.",
    );
  }

  // 4. Evidence analysis.
  const unprocessedPhoto = state.evidence.find((e) => e.role === "photo" && !e.analysis && e.status === "uploaded");
  if (unprocessedPhoto) {
    return propose(
      "analyze_photo",
      { evidenceId: unprocessedPhoto.id },
      "A photo was uploaded and has not been inspected yet. Use the configured perception provider; if unavailable, it is marked unavailable as an evidence item.",
    );
  }
  const unprocessedLabel = state.evidence.find(
    (e) => e.role !== "photo" && e.status === "uploaded" && !e.analysis,
  );
  if (unprocessedLabel) {
    return propose(
      "extract_document_or_label",
      {},
      "A label or document was uploaded and has not been read yet.",
    );
  }

  // 5. Location / jurisdiction.
  if (!state.location && category?.needsLocation === "required") {
    return propose(
      "ask_user",
      {
        question: "Which city or area is this in? A landmark, area name or city is enough.",
        reason:
          "This issue depends on which local or state authority and registry records apply. Location is optional for other issue types, but needed here to look up the correct route.",
        kind: "location",
        options: ["Mumbai", "Elsewhere in Maharashtra", "Elsewhere in India"],
        allowFreeText: true,
      },
      "The category requires a location before authority and legal registry lookups can be scoped.",
    );
  }
  if (state.location && !state.location.jurisdiction) {
    return propose(
      "reverse_geocode",
      {},
      "The user supplied a location with consent. Map its text to versioned registry coverage; no live geocoder is called.",
    );
  }

  // 6. Food label extraction, confirmation and additive interpretation.
  if (state.domain === "food") {
    const unansweredConfirmation = pendingConfirmationAnswer(state);
    const labelEvidence = state.evidence.find((e) => e.role === "label" || e.role === "document");
    const needsLabelReading = category?.id === "food_label_additive" || Boolean(labelEvidence);

    if (needsLabelReading && !state.food) {
      if (flags(state, "label_needs_typed_text")) {
        if (unansweredConfirmation) {
          return propose(
            "extract_document_or_label",
            {},
            "The user typed label text after image/label analysis was unavailable. Parse the text they supplied without pretending OCR occurred.",
          );
        }
        return propose(
          "ask_user",
          {
            question: labelEvidence
              ? "Please type the label text you want read — especially the ingredients line and any INS/E codes exactly as printed."
              : "Please type the ingredients line and any INS/E codes printed on the pack (for example: Ingredients: ..., INS 621).",
            reason:
              "Automated photo/label perception is not configured here (or the label was unreadable), so typed text is used instead of guessing from the image.",
            kind: "evidence_confirmation",
            allowFreeText: true,
            targetEvidenceId: labelEvidence?.id,
          },
          "No usable image perception result exists; ask the user for the label text instead of inventing an OCR reading.",
        );
      }
      // No evidence and not yet attempted: run the extractor once so it can
      // check for a provider and fall back to asking for typed text.
      return propose(
        "extract_document_or_label",
        {},
        "This is a food-label question without a parsed label yet. Check for label evidence or user-confirmed text; if none exists, ask for typed label text.",
      );
    }

    if (state.food) {
      const foodUpdatedAt = state.food.updatedAt;
      const newerConfirmation =
        unansweredConfirmation && new Date(unansweredConfirmation.createdAt).getTime() >= new Date(foodUpdatedAt).getTime();
      if (newerConfirmation) {
        return propose(
          "extract_document_or_label",
          {},
          "The user answered an evidence-confirmation question after the last label reading. Re-parse the label with their confirmed text.",
        );
      }
      if (state.food.confirmationNeeded && !flags(state, "label_confirmation_unresolved")) {
        const unresolved = state.food.additiveChecks.filter((c) => c.status === "needs_confirmation" || c.status === "ambiguous");
        const options = unresolved
          .map((c) => c.codeNormalized)
          .filter((c): c is string => Boolean(c));
        const unreadable = unresolved.length > 0 ? unresolved.map((c) => `“${c.codeRaw}”`).join(", ") : "some label text";
        return propose(
          "ask_user",
          {
            question: `Some label text was read with low confidence (${unreadable}). Type or choose the code exactly as printed on the pack.`,
            reason:
              "The label extractor was not confident about an additive code. Guessing could produce a wrong additive identity, so the user must confirm it.",
            kind: "evidence_confirmation",
            options: options.length > 0 ? options : undefined,
            allowFreeText: true,
            targetEvidenceId: labelEvidence?.id,
          },
          "A low-confidence additive code needs user confirmation before it is interpreted or cited.",
        );
      }
      if (state.food.additiveChecks.length > 0 && !flags(state, "additives_interpreted")) {
        return propose(
          "lookup_food_additive",
          {},
          "Additive codes have been read (and confirmed where needed). Interpret them against the bootstrap reference table and flag claims for source review.",
        );
      }
    }
  }

  // 7. Legal retrieval and verification gate.
  if (!state.legalRetrievalDone) {
    return propose(
      "retrieve_legal_sources",
      {},
      "Retrieve candidate legal records for this category and place. Candidates stay hidden until verification.",
    );
  }
  if (state.legalRetrievalDone && !state.legalVerified) {
    return propose(
      "verify_legal_match",
      {},
      "Apply the verification gate (jurisdiction, status, review date) before any legal record can be shown as possibly applicable.",
    );
  }

  // 8. Authority lookup.
  if (!flags(state, "authority_looked_up")) {
    return propose(
      "lookup_authority",
      {},
      "Look up possible official channels in the versioned registry for this category and resolved coverage area.",
    );
  }

  // 9. Draft, verify, approval.
  if (category?.needsDraft) {
    if (!state.draft) {
      return propose(
        "draft_complaint",
        {},
        "This category uses a complaint draft. Compose it deterministically from the structured state and registry sources.",
      );
    }
    const verificationKey = `draft_verification_attempted:${state.draft.id}:${state.draft.version}`;
    if (!state.flags.includes(verificationKey)) {
      return propose(
        "verify_draft",
        {},
        "The current draft version has not been verified. Check every claim, section, deadline, phone number, URL and conclusory phrase before approval.",
      );
    }
    if (!state.draft.verification.passed) {
      return propose(
        "finish",
        {},
        "Draft verification has blocking issues. Approval cannot be requested until the user edits the draft; finish with an actionable next step.",
      );
    }
    if (flags(state, "approval_rejected")) {
      return propose(
        "finish",
        {},
        "The user rejected the approval request. Do not re-request approval for the unchanged payload.",
      );
    }
    const eligible = state.authorities.filter(isAuthorityHandoffEligible);
    if (eligible.length === 0) {
      return propose(
        "finish",
        {},
        "The draft passed verification, but no eligible official channel exists in the registry; no handoff can be prepared.",
      );
    }
    if (!state.pendingApproval && !state.officialChannel) {
      return propose(
        "request_approval",
        {},
        "The draft passed verification and an eligible channel exists. Ask for explicit approval of the exact channel, URL and draft before preparing any handoff.",
      );
    }
  }

  // 10. Finish labels/travel and other no-draft categories.
  return propose(
    "finish",
    {},
    category?.needsDraft
      ? "All needed analysis, registry checks, draft verification and checkpoints are complete."
      : "This category does not require a complaint draft; the label reading or safety guidance is complete and no submission occurs here.",
  );
}

/** Type helper preserved for clarity in planner tests. */
export type { PlannerProviderError };
