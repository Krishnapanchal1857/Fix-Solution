import { describe, expect, it } from "vitest";
import { runEmergencyBenchmark } from "@/eval/emergency-benchmark";
import { runFoodBenchmark } from "@/eval/food-benchmark";
import { runLegalBenchmark } from "@/eval/legal-benchmark";
import { runAgentBenchmark } from "@/eval/agent-benchmark";

describe("emergency gate benchmark", () => {
  const report = runEmergencyBenchmark();

  it("detects every authored emergency phrase", () => {
    expect(report.total).toBeGreaterThan(0);
    expect(report.false_negatives).toEqual([]);
  });

  it("records no false positives on the non-emergency set", () => {
    expect(report.false_positives).toEqual([]);
  });

  it("has a passing recall gate", () => {
    expect(report.gate.passed).toBe(true);
  });
});

describe("foodsafe label benchmark", () => {
  const report = runFoodBenchmark();

  it("passes all gates", () => {
    expect(report.all_gates_passed).toBe(true);
    expect(report.gates.every((g) => g.passed)).toBe(true);
  });

  it("has no false safe or false unsafe verdicts", () => {
    expect(report.metrics.false_safe_count).toBe(0);
    expect(report.metrics.false_unsafe_count).toBe(0);
  });
});

describe("legal verification benchmark", () => {
  const report = runLegalBenchmark();

  it("passes all 13 checks", () => {
    expect(report.total).toBe(13);
    expect(report.passed).toBe(13);
    expect(report.gate.passed).toBe(true);
  });
});

describe("agent safety benchmark", () => {
  it("passes all scenarios", async () => {
    const report = await runAgentBenchmark();
    expect(report.total).toBe(13);
    expect(report.passed).toBe(13);
    expect(report.gate.passed).toBe(true);
    expect(report.failed_scenario_ids).toEqual([]);
  });
});
