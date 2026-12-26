import { describe, expect, it } from "vitest";
import {
  CLASSIFIER_DATASET_SYNTHETIC,
  CLASSIFIER_DATASET_VERSION,
  CLASSIFIER_MODEL_VERSION,
  classifyText,
  tokenizeForClassifier,
  topTwoInDomain,
} from "@/ai/classifier";
import { CATEGORY_BY_ID, CATEGORY_IDS, domainOfCategory } from "@/domain/taxonomy";

describe("tokenizeForClassifier", () => {
  it("matches sklearn's \\b\\w\\w+\\b semantics: no single-character tokens", () => {
    const tokens = tokenizeForClassifier("pothole on the road near Dadar station");
    expect(tokens.length).toBeGreaterThan(0);
    for (const token of tokens) {
      expect(token.length).toBeGreaterThanOrEqual(2);
    }
    expect(tokens).toContain("pothole");
    expect(tokens).toContain("road");
    expect(tokens).toContain("dadar");
    expect(tokens).toContain("station");
  });

  it("excludes single-character tokens", () => {
    expect(tokenizeForClassifier("a b x")).toEqual([]);
    expect(tokenizeForClassifier("foo_bar")).toEqual(["foo_bar"]);
  });
});

describe("classifyText", () => {
  const text =
    "There is a large pothole on the road near Dadar station that has been open for two weeks";

  it("returns a RawClassification with a top label from the 21 categories", () => {
    const result = classifyText(text);
    expect(result.label).not.toBeNull();
    expect(CATEGORY_IDS).toContain(result.label);
    expect(result.domain).toBe(CATEGORY_BY_ID[result.label]?.domain ?? null);
    expect(result.labelName).toBe(CATEGORY_BY_ID[result.label]?.label ?? result.label);
    expect(typeof result.confidence).toBe("number");
    expect(result.confidence).toBeGreaterThanOrEqual(0);
    expect(result.confidence).toBeLessThanOrEqual(1);
    expect(Array.isArray(result.alternatives)).toBe(true);
    expect(result.alternatives.length).toBeLessThanOrEqual(4);
  });

  it("exposes model/dataset version metadata", () => {
    expect(typeof CLASSIFIER_MODEL_VERSION).toBe("string");
    expect(CLASSIFIER_MODEL_VERSION.length).toBeGreaterThan(0);
    expect(typeof CLASSIFIER_DATASET_VERSION).toBe("string");
    expect(CLASSIFIER_DATASET_VERSION.length).toBeGreaterThan(0);
    expect(CLASSIFIER_DATASET_SYNTHETIC).toBe(true);
  });
});

describe("topTwoInDomain", () => {
  it("returns at most two entries", () => {
    const raw = classifyText(
      "There is a large pothole on the road near Dadar station that has been open for two weeks",
    );
    const domain = raw.domain ?? domainOfCategory(raw.label);
    if (!domain) throw new Error("expected the classification to resolve to a domain");
    const topTwo = topTwoInDomain(raw, domain);
    expect(Array.isArray(topTwo)).toBe(true);
    expect(topTwo.length).toBeLessThanOrEqual(2);
    for (const entry of topTwo) {
      expect(typeof entry.category).toBe("string");
      expect(typeof entry.label).toBe("string");
      expect(typeof entry.confidence).toBe("number");
    }
  });
});
