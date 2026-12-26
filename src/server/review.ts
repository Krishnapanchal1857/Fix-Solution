import { timingSafeEqual } from "node:crypto";
import type { ReviewItem } from "@/domain/schemas";
import { reviewActionSchema } from "@/domain/schemas";
import type { AppConfig } from "./config";
import { HttpError } from "./http";
import type { CaseStore } from "./store";
import { z } from "zod";

export type ReviewAction = z.infer<typeof reviewActionSchema>;

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) {
    // Compare against itself to keep timing consistent for wrong-length guesses.
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

/**
 * Review queue access is gated by a separate reviewer token (header
 * `x-reviewer-token`). The token is never the session cookie and is not
 * accepted from query strings, so it does not end up in logs or history.
 */
export function assertReviewer(request: Request, config: AppConfig): void {
  if (!config.reviewerToken || config.reviewerToken.length < 8) {
    throw new HttpError(
      503,
      "The human review queue is not configured in this environment. Set REVIEWER_TOKEN (at least 8 characters) on the server to enable it.",
      "review_unconfigured",
    );
  }
  const supplied = request.headers.get("x-reviewer-token") ?? "";
  if (!supplied || !safeEqual(supplied, config.reviewerToken)) {
    throw new HttpError(401, "A valid reviewer token is required to open the review queue.", "reviewer_unauthorized");
  }
}

export interface ReviewList {
  items: ReviewItem[];
  guidance: string;
}

export async function listReview(store: CaseStore): Promise<ReviewList> {
  return {
    items: await store.listReviewItems(),
    guidance:
      "Corrections recorded here are reviewer opinions about uncertain model outputs. They are not automatically treated as training truth and are never merged into the model without a separate, consented, reviewed dataset process. Snippets come from synthetic or sealed-demo inputs only.",
  };
}

export interface ReviewDecisionResult {
  item: ReviewItem;
  correctedLabel: string | null;
}

export async function decideReviewItem(
  store: CaseStore,
  id: string,
  action: ReviewAction,
  now: Date = new Date(),
): Promise<ReviewDecisionResult> {
  const existing = await store.getReviewItem(id);
  if (!existing) throw new HttpError(404, "Review item not found.", "review_item_not_found");
  // correct → reviewer supplies the right label; confirm → reviewer agrees with the model label;
  // reject → reviewer judges the item unusable (no label recorded, model label stays as-is).
  const status = action.decision === "correct" ? "corrected" : action.decision === "confirm" ? "confirmed" : "rejected";
  const correctedLabel =
    action.decision === "correct"
      ? action.correctedLabel
      : action.decision === "confirm"
        ? existing.predictedLabel
        : null;
  const reviewerNote =
    action.decision === "reject" && !action.note
      ? "Reviewer rejected this item (no corrected label supplied)."
      : action.note ?? null;
  const updated = await store.updateReviewItem(id, {
    status,
    correctedLabel,
    reviewerNote,
    reviewedAt: now.toISOString(),
  });
  if (!updated) throw new HttpError(404, "Review item not found.", "review_item_not_found");
  await store.recordAudit({
    actorRef: "reviewer",
    action: "review.decided",
    targetType: "review_item",
    targetRef: id,
    metadata: { decision: action.decision, correctedLabel: correctedLabel ?? undefined },
  });
  return { item: updated, correctedLabel };
}
