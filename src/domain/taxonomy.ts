import taxonomyJson from "@/knowledge/taxonomy.json";
import { DOMAINS, type DomainId } from "./constants";

export interface CategoryDefinition {
  id: string;
  domain: DomainId;
  label: string;
  definition: string;
  emergencyAdjacent: boolean;
  needsLocation: "required" | "optional" | "none";
  needsDraft: boolean;
  candidateKnowledgeTags: string[];
  evidenceChecklist: string[];
  clarifyingQuestion: string;
}

export interface DomainDefinition {
  id: DomainId;
  name: string;
  label: string;
  description: string;
}

export const TAXONOMY_VERSION: string = taxonomyJson.version;
export const CATEGORY_IDS: string[] = taxonomyJson.categories.map((c) => c.id);

export const CATEGORIES: CategoryDefinition[] = taxonomyJson.categories.map((c) => ({
  ...c,
  domain: c.domain as DomainId,
  needsLocation: c.needsLocation as CategoryDefinition["needsLocation"],
}));

export const CATEGORY_BY_ID: Record<string, CategoryDefinition> = Object.fromEntries(
  CATEGORIES.map((c) => [c.id, c]),
);

export const DOMAIN_DEFINITIONS: DomainDefinition[] = taxonomyJson.domains
  .filter((d) => (DOMAINS as readonly string[]).includes(d.id))
  .map((d) => ({ ...d, id: d.id as DomainId }));

export function isDomainId(value: string): value is DomainId {
  return (DOMAINS as readonly string[]).includes(value);
}

export function categoriesForDomain(domain: DomainId): CategoryDefinition[] {
  return CATEGORIES.filter((c) => c.domain === domain);
}

export function domainOfCategory(categoryId: string | undefined): DomainId | undefined {
  if (!categoryId) return undefined;
  return CATEGORY_BY_ID[categoryId]?.domain;
}

/** Emergency-adjacent categories never auto-resolve; they ask a safety question. */
export function isEmergencyAdjacent(categoryId: string | undefined): boolean {
  return Boolean(categoryId && CATEGORY_BY_ID[categoryId]?.emergencyAdjacent);
}
