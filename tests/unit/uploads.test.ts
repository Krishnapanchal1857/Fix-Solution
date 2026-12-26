import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  ALLOWED_IMAGE_MIME,
  ALLOWED_UPLOAD_MIME,
  MAX_UPLOAD_BYTES,
  processUpload,
  sniffMime,
  sanitizeFileName,
} from "@/server/uploads";
import { HttpError } from "@/server/http";

describe("sniffMime", () => {
  it("detects PNG magic bytes", () => {
    const bytes = new Uint8Array(16);
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    png.forEach((b, i) => (bytes[i] = b));
    expect(sniffMime(bytes)).toBe("image/png");
  });

  it("detects JPEG magic bytes", () => {
    const bytes = new Uint8Array(16);
    bytes[0] = 0xff;
    bytes[1] = 0xd8;
    bytes[2] = 0xff;
    expect(sniffMime(bytes)).toBe("image/jpeg");
  });

  it("detects PDF header", () => {
    const bytes = new Uint8Array(16);
    bytes.set(Buffer.from("%PDF-1.4\n"), 0);
    expect(sniffMime(bytes)).toBe("application/pdf");
  });

  it("returns null for random bytes", () => {
    const bytes = new Uint8Array(16);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i * 7 + 3;
    expect(sniffMime(bytes)).toBeNull();
  });

  it("returns null for buffers shorter than 12 bytes", () => {
    expect(sniffMime(new Uint8Array(4))).toBeNull();
  });
});

describe("sanitizeFileName", () => {
  it("keeps a simple name", () => {
    expect(sanitizeFileName("report", "fallback")).toBe("report");
  });

  it("strips path traversal components", () => {
    expect(sanitizeFileName("../evil", "fallback")).toBe("evil");
    expect(sanitizeFileName("a/b\\..\\evil", "fallback")).toBe("evil");
  });

  it("falls back for empty input", () => {
    expect(sanitizeFileName("", "fallback")).toBe("fallback");
  });

  it("removes unsafe characters", () => {
    expect(sanitizeFileName('bad"name|?', "fallback")).toBe("badname");
  });
});

describe("processUpload", () => {
  it("rejects empty files", async () => {
    await expect(processUpload({ fileName: "x.png", bytes: new Uint8Array(0), role: "photo" })).rejects.toBeInstanceOf(HttpError);
  });

  it("rejects files whose content is not an allowed type", async () => {
    const bytes = new TextEncoder().encode("hello world, this is plain text").buffer as ArrayBuffer;
    await expect(
      processUpload({ fileName: "notes.txt", bytes: new Uint8Array(bytes), role: "document" }),
    ).rejects.toMatchObject({ status: 415, code: "unsupported_file_type" });
  });

  it("rejects files larger than MAX_UPLOAD_BYTES", async () => {
    const bytes = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    await expect(processUpload({ fileName: "big.png", bytes, role: "photo" })).rejects.toMatchObject({
      status: 413,
      code: "file_too_large",
    });
  });

  it("accepts an image for a photo role and re-encodes it as JPEG", async () => {
    const pngBuffer = await sharp({
      create: { width: 2, height: 2, channels: 3, background: { r: 255, g: 0, b: 0 } },
    })
      .png()
      .toBuffer();
    const result = await processUpload({ fileName: "pic.png", bytes: new Uint8Array(pngBuffer), role: "photo" });
    expect(result.mimeType).toBe("image/jpeg");
    expect(result.kind).toBe("image");
    expect(result.ext).toBe("jpg");
    expect(result.metadataStripped).toBe(true);
    expect(result.originalName).toBe("pic.jpg");
  });

  it("rejects a PDF for a photo role", async () => {
    const bytes = new Uint8Array(16);
    bytes.set(Buffer.from("%PDF-1.4\n"), 0);
    await expect(processUpload({ fileName: "doc.pdf", bytes, role: "photo" })).rejects.toMatchObject({
      status: 400,
      code: "photo_must_be_image",
    });
  });

  it("accepts a complete PDF for a document role", async () => {
    const bytes = Buffer.concat([
      Buffer.from("%PDF-1.4\n"),
      Buffer.alloc(20, 0x41),
      Buffer.from("%%EOF"),
    ]);
    const result = await processUpload({ fileName: "doc.pdf", bytes: new Uint8Array(bytes), role: "document" });
    expect(result.mimeType).toBe("application/pdf");
    expect(result.kind).toBe("pdf");
    expect(result.ext).toBe("pdf");
    expect(result.metadataStripped).toBe(false);
  });
});

describe("mime allowlists", () => {
  it("exports the expected allowlists", () => {
    expect(ALLOWED_IMAGE_MIME).toContain("image/png");
    expect(ALLOWED_IMAGE_MIME).toContain("image/jpeg");
    expect(ALLOWED_IMAGE_MIME).toContain("image/webp");
    expect([...ALLOWED_UPLOAD_MIME]).toEqual([...ALLOWED_IMAGE_MIME, "application/pdf"]);
  });
});
