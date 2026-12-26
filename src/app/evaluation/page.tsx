import { readFileSync } from "node:fs";
import path from "node:path";
import { EvalDashboard } from "@/components/evaluation/EvalDashboard";
import type { EvalHistoryEntry, EvalMetrics, EvalReport } from "@/components/evaluation/EvalDashboard";

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(path.join(process.cwd(), "artifacts", "evaluation", file), "utf8")) as T;
  } catch {
    return null;
  }
}

export default function EvaluationPage() {
  const metrics = readJson<EvalMetrics>("classification_metrics.json");
  const report = readJson<EvalReport>("benchmark_report.json");
  const history = readJson<EvalHistoryEntry[]>("model_history.json");
  return <EvalDashboard metrics={metrics} report={report} history={history} />;
}
