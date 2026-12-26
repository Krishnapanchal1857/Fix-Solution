import { createHash } from "node:crypto";
import type { PendingApproval } from "@/domain/schemas";

export interface ApprovalPayloadBasis {
  /** Unique id of the pending approval request; prevents an old approval matching a new request. */
  approvalId: string;
  action: PendingApproval["action"];
  channelName: string;
  channelUrl: string;
  draftId: string;
  draftVersion: number;
  payloadPreview: string;
}

/** SHA-256 over the exact preview, channel, draft version and pending request id shown to the user. */
export function computeApprovalHash(payload: ApprovalPayloadBasis): string {
  const canonical = [
    payload.approvalId,
    payload.action,
    payload.channelName,
    payload.channelUrl,
    payload.draftId,
    String(payload.draftVersion),
    payload.payloadPreview,
  ].join("\n");
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export interface ApprovalPreviewInput {
  draftBody: string;
  channelName: string;
  channelUrl: string;
  legalRecordIds: string[];
  authorityName: string;
}

export function buildApprovalPreview(input: ApprovalPreviewInput): string {
  return [
    "Action: Open the official channel in a new tab. This is a handoff only — FixSolution does not submit anything.",
    `Destination: ${input.authorityName} — ${input.channelName}`,
    `URL: ${input.channelUrl}`,
    `Eligible legal record ids referenced: ${input.legalRecordIds.length > 0 ? input.legalRecordIds.join(", ") : "none"}`,
    "Draft text you would copy into the portal:",
    input.draftBody,
  ].join("\n");
}
