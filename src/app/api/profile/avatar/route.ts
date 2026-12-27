import type { NextRequest } from "next/server";
import { avatarInputSchema } from "@/domain/schemas";
import { requireAuth } from "@/server/auth";
import { handleRouteError, HttpError, jsonOk, parseJsonBody } from "@/server/http";
import { publicUser } from "@/server/session";

export const dynamic = "force-dynamic";

const MAX_AVATAR_BYTES = 200 * 1024;
const DATA_URL = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;

function sniffImage(mime: string, bytes: Buffer): boolean {
  if (mime === "png") return bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (mime === "jpeg") return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "webp") {
    return bytes.length > 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
  }
  return false;
}

/**
 * PUT /api/profile/avatar — stores a small, client-re-encoded profile photo as
 * a data URL, or removes it with `{ image: null }`. Bytes are validated against
 * magic numbers and capped at 200 KB; nothing is written to public storage.
 */
export async function PUT(request: NextRequest) {
  try {
    const ctx = await requireAuth(request, {
      rate: { scope: "profile:avatar", limit: 20, windowMs: 60_000 },
    });
    const input = await parseJsonBody(request, avatarInputSchema, 450_000);
    let image: string | null = null;
    if (input.image !== null) {
      const match = DATA_URL.exec(input.image);
      if (!match) {
        throw new HttpError(400, "Profile photos must be a PNG, JPEG or WebP image.", "invalid_avatar");
      }
      const mime = match[1]!;
      const bytes = Buffer.from(match[2]!, "base64");
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_AVATAR_BYTES) {
        throw new HttpError(413, "Profile photos must be 200 KB or smaller after resizing.", "avatar_too_large");
      }
      if (!sniffImage(mime, bytes)) {
        throw new HttpError(400, "The image data does not match its declared type.", "invalid_avatar");
      }
      image = input.image;
    }
    const updated = await ctx.store.updateUser(ctx.sid, { image });
    if (!updated) throw new HttpError(401, "Your session has expired. Reload the page to continue.", "no_session");
    await ctx.store.recordAudit({
      actorRef: ctx.sid,
      action: "profile.avatar_updated",
      targetType: "user",
      targetRef: ctx.sid,
      metadata: { present: image !== null },
    });
    return jsonOk({ user: publicUser(updated) });
  } catch (error) {
    return handleRouteError(error);
  }
}
