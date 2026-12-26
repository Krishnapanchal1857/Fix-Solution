import type { EvidenceItem } from "@/domain/schemas";
import type { LabelPerception, PhotoPerception, FixturePerceptionConfig } from "@/ai/perception";

export type DemoScenarioId = "pothole" | "bribe" | "food_label" | "stalking";

export interface DemoScenario {
  id: DemoScenarioId;
  title: string;
  domain: "civic" | "food" | "safety";
  /** Card summary. */
  blurb: string;
  /** One-line description of the path the demo shows. */
  pathPreview: string;
  /** Fictional report that opens the demo case. */
  description: string;
  caseTitle: string;
  language: "en";
  locationLabel?: string;
  consents: {
    aiProcessing: true;
    evidenceStorage: boolean;
    locationAccess: boolean;
    researchModelImprovement: false;
  };
  setup: "photo" | "label" | "none";
  /** Shown on the scenario page before the run for emergency-adjacent scenarios. */
  safetyNotice?: string;
}

export const DEMO_BANNER =
  "Demonstration only — fictional data, simulated actions and no real government submission.";

/* Fictional preview images (generated for this demo only; they are not real photographs). */
const PREVIEW_POTHOLE =
  "data:image/png;base64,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";

const PREVIEW_LABEL =
  "data:image/png;base64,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";

export const DEMO_PHOTO_FIXTURE: PhotoPerception = {
  provider: "fixture",
  summary:
    "Fictional demo image: an irregular dark depression in an asphalt road lane with broken edges and standing water inside it.",
  observableFeatures: [
    "Broken asphalt around the edge of the depression",
    "Water collected at the bottom of the hole",
    "Lane markings continue on either side of the defect",
    "No warning cone or barricade visible in the frame",
  ],
  possibleCategory: "civic_road_infrastructure",
  confidence: 0.86,
  safetyObservations: [
    "The depression sits in a vehicle lane; the image does not show whether it is lit at night.",
  ],
  caveats: [
    "Fictional fixture image for the demonstration; not a site inspection.",
    "The image cannot establish how long the defect has existed or which authority is responsible for it.",
  ],
};

export const DEMO_LABEL_FIXTURE: LabelPerception = {
  provider: "fixture",
  rawText: [
    "Demo Foods (fictional) — Roasted Namkeen Mix, 200 g",
    "Ingredients: Rice flakes, peanuts, edible vegetable oil, spices, acidity regulator (INS 62l).",
    "Allergen information: Contains peanuts.",
    "Net quantity: 200 g",
    "Best before 30 days from packing.",
    "Storage: Keep in a cool, dry place.",
  ].join("\n"),
  fields: {
    productName: "Roasted Namkeen Mix",
    brand: "Demo Foods (fictional)",
    ingredientsText:
      "Rice flakes, peanuts, edible vegetable oil, spices, acidity regulator (INS 62l)",
    allergensText: "Contains peanuts",
    nutritionText: null,
    netQuantity: "200 g",
    fssaiLicence: null,
    batch: null,
    dateMark: "Best before 30 days from packing",
    claimsText: null,
  },
  fieldConfidence: {
    productName: 0.96,
    brand: 0.94,
    ingredientsText: 0.58,
    allergensText: 0.91,
    netQuantity: 0.92,
    dateMark: 0.84,
    nutritionText: 0.2,
    fssaiLicence: 0.0,
    batch: 0.0,
    claimsText: 0.0,
  },
  uncertainFields: ["ingredientsText", "fssaiLicence", "nutritionText"],
  warnings: [
    "The last character of “INS 62l” is unclear in the fictional image; it may be the digit 1 or the letter l. User confirmation is required.",
    "FSSAI licence number and nutrition table were not legible in the fictional demo label.",
  ],
};

export const DEMO_SCENARIOS: DemoScenario[] = [
  {
    id: "pothole",
    title: "Pothole on a main road",
    domain: "civic",
    blurb:
      "A deep pothole outside a station, with a fictional photo and a consented area name. Shows evidence analysis, location coverage, withheld legal candidates, draft verification, approval and handoff.",
    pathPreview: "photo → location coverage → registry → draft → approval → handoff",
    description:
      "There is a large pothole on the road outside Dadar station that has been open for two weeks. Two-wheelers swerve around it during the morning rush. I have attached a photo.",
    caseTitle: "Pothole outside Dadar station (demo)",
    language: "en",
    locationLabel: "Dadar, Mumbai",
    consents: {
      aiProcessing: true,
      evidenceStorage: true,
      locationAccess: true,
      researchModelImprovement: false,
    },
    setup: "photo",
  },
  {
    id: "bribe",
    title: "Bribe demanded at a ward office",
    domain: "civic",
    blurb:
      "A fictional report of a cash demand at a municipal counter. Shows neutral allegation wording, a possible anti-corruption channel, explicit approval and a simulated handoff.",
    pathPreview: "classification → allegation-neutral draft → approval → simulated handoff",
    description:
      "A ward office clerk demanded a bribe of five thousand rupees to process my property tax receipt and said the file would not move without it.",
    caseTitle: "Bribe demand at ward office (demo)",
    language: "en",
    locationLabel: "Bandra, Mumbai",
    consents: {
      aiProcessing: true,
      evidenceStorage: false,
      locationAccess: true,
      researchModelImprovement: false,
    },
    setup: "none",
  },
  {
    id: "food_label",
    title: "Misread additive code on a namkeen label",
    domain: "food",
    blurb:
      "A fictional label image where the last character of an additive code is unclear. The agent asks you to confirm the code before interpreting it, then checks a bootstrap reference table.",
    pathPreview: "label read → you confirm INS 621 → additive reference → FSSAI channel",
    description:
      "I want help reading the label of this namkeen packet. A code in the ingredients is hard to read on the pack. I have attached the fictional label image.",
    caseTitle: "Namkeen label additive code (demo)",
    language: "en",
    consents: {
      aiProcessing: true,
      evidenceStorage: true,
      locationAccess: false,
      researchModelImprovement: false,
    },
    setup: "label",
  },
  {
    id: "stalking",
    title: "Stalking by a former colleague",
    domain: "safety",
    blurb:
      "A non-emergency safety report. Emergency numbers stay first, then the workspace prepares neutral options and a draft you alone can choose to hand off.",
    pathPreview: "safety notice (112 / 181) → neutral draft → approval → simulated handoff",
    description:
      "A former colleague has been stalking me and sending repeated unwanted messages for the past month. I have not confronted him. I want to know what my options are and how to keep evidence safely.",
    caseTitle: "Stalking by a former colleague (demo)",
    language: "en",
    consents: {
      aiProcessing: true,
      evidenceStorage: false,
      locationAccess: false,
      researchModelImprovement: false,
    },
    setup: "none",
    safetyNotice:
      "This fictional scenario is not an emergency. If you or someone else is in immediate danger, call 112 now, or the Women Helpline 181 for support. FixSolution does not dispatch help.",
  },
];

export function getDemoScenario(id: string): DemoScenario | null {
  return DEMO_SCENARIOS.find((s) => s.id === id) ?? null;
}

export function demoScenarioIds(): DemoScenarioId[] {
  return DEMO_SCENARIOS.map((s) => s.id);
}

/** Evidence created with the demo case. Label analysis is fixture data; photo analysis runs live with the fixture provider. */
export function buildDemoEvidence(scenario: DemoScenario, nowIso: string): EvidenceItem[] {
  if (scenario.id === "pothole") {
    return [
      {
        id: "ev_demo_pothole_photo",
        kind: "image",
        role: "photo",
        fileName: "demo-pothole.png",
        mimeType: "image/png",
        sizeBytes: 4758,
        sha256: "demo-fixture-pothole-preview",
        consent: true,
        createdAt: nowIso,
        status: "uploaded",
        previewDataUrl: PREVIEW_POTHOLE,
      },
    ];
  }
  if (scenario.id === "food_label") {
    return [
      {
        id: "ev_demo_label_photo",
        kind: "image",
        role: "label",
        fileName: "demo-namkeen-label.png",
        mimeType: "image/png",
        sizeBytes: 11088,
        sha256: "demo-fixture-label-preview",
        consent: true,
        createdAt: nowIso,
        status: "needs_confirmation",
        previewDataUrl: PREVIEW_LABEL,
        analysis: {
          kind: "label",
          provider: "fixture",
          status: "needs_confirmation",
          rawText: DEMO_LABEL_FIXTURE.rawText,
          fields: { ...DEMO_LABEL_FIXTURE.fields },
          fieldConfidence: { ...DEMO_LABEL_FIXTURE.fieldConfidence },
          uncertainFields: [...DEMO_LABEL_FIXTURE.uncertainFields],
          warnings: [
            ...DEMO_LABEL_FIXTURE.warnings,
            "Fixture label transcription for the demonstration — fictional product, not a real label.",
          ],
          analyzedAt: nowIso,
        },
      },
    ];
  }
  return [];
}

export function demoPerceptionFixture(scenario: DemoScenario): FixturePerceptionConfig | null {
  if (scenario.id === "pothole") return { photo: DEMO_PHOTO_FIXTURE };
  if (scenario.id === "food_label") return { label: DEMO_LABEL_FIXTURE };
  return null;
}
