import { describe, expect, it } from "vitest";
import { emptyLabelFields, extractAdditiveMentions, parseFoodLabel } from "@/ai/food-parser";
import type { RawLabelExtraction } from "@/ai/food-parser";
import { FOOD_FIXTURES } from "@/eval/food-benchmark";

function extractionFor(fixture: (typeof FOOD_FIXTURES)[number]): RawLabelExtraction {
  return {
    provider: "fixture",
    rawText: fixture.rawText,
    fields: { ...emptyLabelFields(), ...(fixture.fields ?? {}) },
    fieldConfidence: fixture.fieldConfidence ?? {},
    uncertainFields: fixture.uncertainFields ?? [],
    warnings: [],
  };
}

describe("extractAdditiveMentions", () => {
  it("resolves INS 621 to the registry key INS621", () => {
    const mentions = extractAdditiveMentions("flavour enhancer (INS 621)");
    expect(mentions).toHaveLength(1);
    expect(mentions[0]?.key).toBe("INS621");
  });

  it("resolves the parenthesised sub-code INS 500(ii) to INS500II", () => {
    const mentions = extractAdditiveMentions("raising agent (INS 500(ii))");
    expect(mentions).toHaveLength(1);
    expect(mentions[0]?.key).toBe("INS500II");
  });

  it("flags a misread last character as ambiguous", () => {
    const mentions = extractAdditiveMentions("acidity regulator (INS 62l)");
    expect(mentions[0]?.ambiguous).toBe(true);
  });

  it("does not invent an identity for a clean unknown code", () => {
    const mentions = extractAdditiveMentions("colour (INS 999)");
    expect(mentions[0]?.key).toBe("INS999");
    expect(mentions[0]?.ambiguous).toBe(false);
  });
});

describe("parseFoodLabel fixtures", () => {
  it("parses every authored fixture without crashing", () => {
    for (const fixture of FOOD_FIXTURES) {
      const result = parseFoodLabel(extractionFor(fixture));
      expect(result).toBeDefined();
    }
  });

  it("resolves INS 621 to Monosodium glutamate", () => {
    const fixture = FOOD_FIXTURES.find((f) => f.id === "known_ins_621")!;
    const result = parseFoodLabel(extractionFor(fixture));
    const check = result.additiveChecks.find((c) => c.codeNormalized === "INS621");
    expect(check?.status).toBe("known");
    expect(check?.name).toContain("Monosodium glutamate");
  });

  it("keeps a misread code as needs_confirmation", () => {
    const fixture = FOOD_FIXTURES.find((f) => f.id === "ambiguous_misread_62l")!;
    const result = parseFoodLabel(extractionFor(fixture));
    expect(result.additiveChecks.some((c) => c.status === "needs_confirmation")).toBe(true);
  });
});
