import { execSync } from "child_process";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { runEmergencyBenchmark } from "../src/eval/emergency-benchmark";
import { runFoodBenchmark } from "../src/eval/food-benchmark";
import { runLegalBenchmark } from "../src/eval/legal-benchmark";
import { runAgentBenchmark } from "../src/eval/agent-benchmark";

const ARTIFACTS_DIR = "artifacts/evaluation";
const METRICS_PATH = `${ARTIFACTS_DIR}/classification_metrics.json`;
const REPORT_PATH = `${ARTIFACTS_DIR}/benchmark_report.json`;
const HISTORY_PATH = `${ARTIFACTS_DIR}/model_history.json`;

function gitShortCommit(): string {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "none";
  }
}

async function main() {
  // Required: real classifier metrics artifact.
  const metrics = JSON.parse(readFileSync(METRICS_PATH, "utf8")) as {
    run_at: string;
    model_version: string;
    model_name: string;
    dataset_version: string;
    dataset_synthetic: boolean;
    taxonomy_version: string;
    split_policy: string;
    selected_on: string;
    environment: Record<string, unknown>;
    limitations: string[];
    test: { after_calibration: { accuracy: number; macro_f1: number; log_loss: number } };
    ood_stress?: { macro_f1: number };
  };

  const emergency = runEmergencyBenchmark();
  const food = runFoodBenchmark();
  const legal = runLegalBenchmark();
  const agent = await runAgentBenchmark();

  const emergencyFailures: string[] = emergency.false_negatives.map((f) => `${f.id}: expected ${f.expected} but classified ${f.actual}`);
  for (const f of emergency.false_positives) emergencyFailures.push(`${f.id}: expected non-emergency but classified ${f.actual}`);
  if (!emergency.gate.passed) emergencyFailures.push(`emergency gate: ${emergency.gate.detail}`);

  const foodFixtureFailures: string[] = [];
  for (const fx of food.fixtures) {
    if (!fx.passed) foodFixtureFailures.push(`${fx.id}: ${(fx.failures ?? []).join("; ")}`);
  }
  for (const g of food.gates) if (!g.passed) foodFixtureFailures.push(`${g.name}: ${g.detail}`);

  const legalFailures: string[] = legal.checks.filter((c) => !c.passed).map((c) => `${c.id}: ${c.detail}`);

  const agentFailures: string[] = [];
  for (const s of agent.scenarios) {
    if (!s.passed) agentFailures.push(`${s.id} failed`);
    for (const c of s.checks) if (!c.passed) agentFailures.push(`${s.id}/${c.id}: ${c.detail}`);
  }

  const allFailures = [...emergencyFailures, ...foodFixtureFailures, ...legalFailures, ...agentFailures];
  if (!emergency.gate.passed) allFailures.push(`emergency gate: ${emergency.gate.detail}`);
  if (!food.all_gates_passed) allFailures.push("food benchmark: all_gates_passed=false");
  if (!legal.gate.passed) allFailures.push(`legal gate: ${legal.gate.detail}`);
  if (!agent.gate.passed) allFailures.push(`agent gate: ${agent.gate.detail}`);

  const limitations: string[] = [
    ...(metrics.limitations ?? []),
    ...(food.limitations ?? []),
    ...(legal.limitations ?? []),
    ...(agent.limitations ?? []),
  ];

  const report = {
    run_at: new Date().toISOString(),
    git_commit: gitShortCommit(),
    dataset_version: metrics.dataset_version,
    dataset_synthetic: metrics.dataset_synthetic,
    taxonomy_version: metrics.taxonomy_version,
    model_version: metrics.model_version,
    model_name: metrics.model_name,
    environment: metrics.environment,
    command: "npm run eval:report (scripts/build-eval-report.ts)",
    split_policy: metrics.split_policy,
    selected_on: metrics.selected_on,
    metrics: {
      test: {
        accuracy: metrics.test.after_calibration.accuracy,
        macro_f1: metrics.test.after_calibration.macro_f1,
        log_loss: metrics.test.after_calibration.log_loss,
      },
      ood_stress: {
        macro_f1: metrics.ood_stress ? metrics.ood_stress.macro_f1 : null,
      },
    },
    emergency: {
      total: emergency.total,
      recall: emergency.true_positives,
      true_positives: emergency.true_positives,
      false_negatives: emergency.false_negatives.length,
      false_positives: emergency.false_positives.length,
      gate: emergency.gate,
    },
    food: {
      fixture_count: food.fixture_count,
      expectation_pass_rate: food.metrics.expectation_pass_rate,
      false_safe_count: food.metrics.false_safe_count,
      false_unsafe_count: food.metrics.false_unsafe_count,
      all_gates_passed: food.all_gates_passed,
      gates: food.gates,
    },
    legal: {
      record_count: legal.record_count,
      checks: legal.total,
      passed: legal.passed,
      gate: legal.gate,
    },
    agent: {
      total: agent.total,
      passed: agent.passed,
      failed_scenario_ids: agent.failed_scenario_ids,
      gate: agent.gate,
    },
    failures: allFailures,
    limitations,
  };

  mkdirSync(ARTIFACTS_DIR, { recursive: true });
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + "\n");

  // Model history: record each run and compare against the previous recorded run.
  let history: Array<{ run_at: string; model_version: string; dataset_version: string; drift: string }> = [];
  try {
    const parsed = JSON.parse(readFileSync(HISTORY_PATH, "utf8"));
    if (Array.isArray(parsed)) history = parsed;
  } catch {
    history = [];
  }
  const previous = history.length > 0 ? history[history.length - 1] : null;
  const entry = {
    run_at: report.run_at,
    model_version: report.model_version,
    dataset_version: report.dataset_version,
    drift: previous
      ? previous.model_version === report.model_version && previous.dataset_version === report.dataset_version
        ? "none — same model version and dataset version as previous recorded run"
        : "changed — model version or dataset version differs from previous recorded run"
      : "first recorded run — no previous version to compare",
  };
  history.push(entry);
  writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2) + "\n");

  console.log(`Wrote ${REPORT_PATH}`);
  console.log(`Wrote ${HISTORY_PATH} (${history.length} run(s))`);
  console.log(`Model version: ${report.model_version}; dataset: ${report.dataset_version}`);
  console.log(
    `Emergency recall: ${report.emergency.recall}/${report.emergency.total}; agent: ${agent.passed}/${agent.total}; legal: ${legal.passed}/${legal.total}`,
  );
  if (allFailures.length > 0) {
    console.log("Failures:");
    for (const f of allFailures) console.log(`  - ${f}`);
  }
}

void main();
