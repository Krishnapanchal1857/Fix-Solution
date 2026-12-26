import { describe, expect, it } from "vitest";
import { assessEmergency } from "@/ai/emergency";

describe("assessEmergency", () => {
  it("detects an immediate danger in English", () => {
    const result = assessEmergency("Someone is following me right now and I am scared.");
    expect(result.level).toBe("emergency");
  });

  it("detects emergencies in Hindi", () => {
    const result = assessEmergency("मैं अभी पीछा कर रहा हूँ, किसी के पीछे चल रहा है");
    expect(result.level).toBe("emergency");
  });

  it("detects an urgent safety concern without immediate danger", () => {
    const result = assessEmergency("Someone threatened me near my home last night.");
    expect(result.level).toBe("urgent");
  });

  it("does not flag a negated safety phrase as an emergency", () => {
    const result = assessEmergency("No one is following me, but I want to report a broken streetlight.");
    expect(result.level).not.toBe("emergency");
  });

  it("reports negation awareness for a negated match", () => {
    const result = assessEmergency("No one is following me right now.");
    expect(result.negatedMatches).toBeGreaterThan(0);
  });
});
