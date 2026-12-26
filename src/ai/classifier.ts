import modelJson from "@/knowledge/model/classifier.json";
import { CATEGORY_BY_ID, TAXONOMY_VERSION } from "@/domain/taxonomy";
import type { DomainId } from "@/domain/constants";

export interface ClassifierModel {
  model_name: string;
  model_version: string;
  taxonomy_version: string;
  dataset_version: string;
  dataset_synthetic: boolean;
  ngram_range: [number, number];
  labels: string[];
  temperature: number;
  decision_threshold: number;
  vocabulary: Record<string, number>;
  idf: number[];
  coef: number[][];
  intercept: number[];
  known_limitations: string[];
}

export const CLASSIFIER_MODEL = modelJson as unknown as ClassifierModel;
export const CLASSIFIER_MODEL_VERSION = CLASSIFIER_MODEL.model_version;
export const CLASSIFIER_DATASET_VERSION = CLASSIFIER_MODEL.dataset_version;
export const CLASSIFIER_DATASET_SYNTHETIC = CLASSIFIER_MODEL.dataset_synthetic;

/**
 * Reproduces scikit-learn's `(?u)\b\w\w+\b` tokens: maximal runs of Unicode
 * letters/digits/underscore of length at least two. JavaScript's ASCII-only
 * \w would silently disagree on Devanagari, so a Unicode property class is used.
 */
export function tokenizeForClassifier(text: string): string[] {
  const matches = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu);
  return matches ?? [];
}

export interface RawClassification {
  label: string;
  domain: DomainId | null;
  labelName: string;
  confidence: number;
  alternatives: Array<{ category: string; label: string; confidence: number }>;
  modelVersion: string;
  datasetVersion: string;
  syntheticDataset: boolean;
  taxonomyVersion: string;
}

/** Pure runtime inference using the exported linear model. No network access. */
export function classifyText(text: string): RawClassification {
  const model = CLASSIFIER_MODEL;
  const tokens = tokenizeForClassifier(text);
  const counts = new Map<string, number>();

  const add = (feature: string) => {
    if (model.vocabulary[feature] !== undefined) {
      counts.set(feature, (counts.get(feature) ?? 0) + 1);
    }
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token) add(token);
    const next = tokens[i + 1];
    if (next) add(`${token} ${next}`);
  }

  // Mirrors TfidfVectorizer(sublinear_tf=True, norm="l2", smooth_idf=True).
  const entries: Array<{ index: number; value: number }> = [];
  let normSq = 0;
  for (const [feature, count] of counts) {
    const index = model.vocabulary[feature];
    if (index === undefined) continue;
    const value = (1 + Math.log(count)) * model.idf[index]!;
    entries.push({ index, value });
    normSq += value * value;
  }
  const norm = Math.sqrt(normSq) || 1;

  const logits = model.intercept.map((bias, classIndex) => {
    const coef = model.coef[classIndex]!;
    let score = bias;
    for (const entry of entries) {
      score += (entry.value / norm) * coef[entry.index]!;
    }
    return score;
  });

  const temperature = model.temperature > 0 ? model.temperature : 1;
  const scaled = logits.map((v) => v / temperature);
  const max = Math.max(...scaled);
  const exps = scaled.map((v) => Math.exp(v - max));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  const probs = exps.map((e) => e / sum);

  const ranked = probs
    .map((confidence, index) => ({
      category: model.labels[index]!,
      label: CATEGORY_BY_ID[model.labels[index]!]?.label ?? model.labels[index]!,
      confidence,
      domain: (CATEGORY_BY_ID[model.labels[index]!]?.domain ?? null) as DomainId | null,
    }))
    .sort((a, b) => b.confidence - a.confidence);

  const top = ranked[0]!;
  return {
    label: top.category,
    domain: top.domain,
    labelName: top.label,
    confidence: Number(top.confidence.toFixed(6)),
    alternatives: ranked.slice(1, 4).map((a) => ({
      category: a.category,
      label: a.label,
      confidence: Number(a.confidence.toFixed(6)),
    })),
    modelVersion: model.model_version,
    datasetVersion: model.dataset_version,
    syntheticDataset: model.dataset_synthetic,
    taxonomyVersion: TAXONOMY_VERSION,
  };
}

export function topTwoInDomain(
  classification: Pick<RawClassification, "alternatives">,
  domain: DomainId,
): Array<{ category: string; label: string; confidence: number }> {
  return classification.alternatives.filter((a) => CATEGORY_BY_ID[a.category]?.domain === domain).slice(0, 2);
}
