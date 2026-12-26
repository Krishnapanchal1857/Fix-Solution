import { createHash } from "node:crypto";
import path from "node:path";
import sharp from "sharp";
import { HttpError } from "./http";

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
export const ALLOWED_IMAGE_MIME = ["image/jpeg", "image/png", "image/webp"] as const;
export const ALLOWED_UPLOAD_MIME = [...ALLOWED_IMAGE_MIME, "application/pdf"] as const;
export type UploadMime = (typeof ALLOWED_UPLOAD_MIME)[number];

export type SniffedMime = UploadMime;

/** Detect the real file type from magic bytes; never trust the browser-provided MIME. */
export function sniffMime(bytes: Uint8Array): SniffedMime | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  const ascii = (start: number, end: number) => Buffer.from(bytes.subarray(start, end)).toString("latin1");
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  return null;
}

export function sanitizeFileName(input: string, fallback: string): string {
  const base = path.basename(input.replace(/\\/g, "/"));
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : fallback;
}

export interface ProcessedUpload {
  bytes: Uint8Array;
  mimeType: UploadMime;
  kind: "image" | "pdf";
  ext: string;
  metadataStripped: boolean;
  sha256: string;
  originalName: string;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Validates upload bytes by magic number, enforces size limits and re-encodes
 * images with sharp (auto-orient, resize cap, JPEG re-encode) so EXIF/GPS and
 * other embedded metadata are stripped. PDFs are checked only for the header
 * and EOF marker; they are treated as untrusted data and never executed.
 */
export async function processUpload(params: {
  fileName: string;
  bytes: Uint8Array;
  role: "photo" | "label" | "document";
}): Promise<ProcessedUpload> {
  const { bytes, role } = params;
  const originalName = sanitizeFileName(params.fileName, role === "photo" ? "photo.jpg" : "attachment.pdf");
  if (bytes.length === 0) throw new HttpError(400, "The uploaded file is empty.", "empty_file");
  if (bytes.length > MAX_UPLOAD_BYTES) {
    throw new HttpError(413, "The file is larger than the 8 MB limit.", "file_too_large");
  }
  const sniffed = sniffMime(bytes);
  if (!sniffed) {
    throw new HttpError(
      415,
      "Only JPEG, PNG and WebP images and PDF documents are accepted. The file content did not match an allowed type.",
      "unsupported_file_type",
    );
  }
  if (role === "photo" && sniffed === "application/pdf") {
    throw new HttpError(400, "Photos must be images (JPEG, PNG or WebP).", "photo_must_be_image");
  }

  if (sniffed === "application/pdf") {
    const buffer = Buffer.from(bytes);
    const head = buffer.subarray(0, Math.min(buffer.length, 1024)).toString("latin1");
    const tail = buffer.subarray(Math.max(0, buffer.length - 2048)).toString("latin1");
    if (!head.includes("%PDF-") || !tail.includes("%%EOF")) {
      throw new HttpError(400, "The PDF file appears incomplete or damaged.", "invalid_pdf");
    }
    return {
      bytes,
      mimeType: "application/pdf",
      kind: "pdf",
      ext: "pdf",
      metadataStripped: false,
      sha256: sha256(bytes),
      originalName,
    };
  }

  try {
    const input = Buffer.from(bytes);
    const meta = await sharp(input, { failOn: "error", limitInputPixels: 40_000_000 }).metadata();
    if (!meta.width || !meta.height) throw new Error("Missing dimensions");
    if (meta.width > 12000 || meta.height > 12000) throw new Error("Dimensions too large");
    const output = await sharp(input, { failOn: "error", limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 86, mozjpeg: true })
      .toBuffer();
    return {
      bytes: new Uint8Array(output),
      mimeType: "image/jpeg",
      kind: "image",
      ext: "jpg",
      metadataStripped: true,
      sha256: sha256(output),
      originalName: originalName.replace(/\.(png|webp|jpeg|jpg)$/i, "") + ".jpg",
    };
  } catch {
    throw new HttpError(
      400,
      "The image could not be decoded. It may be corrupted or not a real image file.",
      "invalid_image",
    );
  }
}
