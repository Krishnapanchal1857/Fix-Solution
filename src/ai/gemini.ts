import { GoogleGenAI } from "@google/genai";

export interface GeminiImageInput {
  mimeType: string;
  dataBase64: string;
}

export interface GeminiJsonRequest {
  model: string;
  systemInstruction: string;
  prompt: string;
  images?: GeminiImageInput[];
  temperature?: number;
}

export interface GeminiClient {
  generateJson(request: GeminiJsonRequest): Promise<string>;
}

/**
 * Server-only Gemini client. The API key is read by the caller from validated
 * server config and never serialized to the browser. Untrusted evidence content
 * is always passed as an image or inside a delimited data block, never mixed
 * into the system instruction.
 */
export function createGeminiClient(apiKey: string): GeminiClient {
  const ai = new GoogleGenAI({ apiKey });
  return {
    async generateJson(request: GeminiJsonRequest): Promise<string> {
      const parts: Array<Record<string, unknown>> = [{ text: request.prompt }];
      for (const image of request.images ?? []) {
        parts.push({ inlineData: { mimeType: image.mimeType, data: image.dataBase64 } });
      }
      const response = await ai.models.generateContent({
        model: request.model,
        contents: [{ role: "user", parts }],
        config: {
          systemInstruction: request.systemInstruction,
          responseMimeType: "application/json",
          temperature: request.temperature ?? 0.1,
        },
      });
      const text =
        typeof (response as { text?: unknown }).text === "string"
          ? ((response as { text: string }).text ?? "")
          : "";
      if (!text) throw new Error("Gemini returned an empty response.");
      return text;
    },
  };
}

/** Pull the first JSON object/array out of a model response (defensive against code fences). */
export function extractJsonText(raw: string): string {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  const start = trimmed.search(/[[{]/);
  if (start === -1) return trimmed;
  return trimmed.slice(start);
}
