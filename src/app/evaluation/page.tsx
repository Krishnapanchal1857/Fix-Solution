import { readFileSync } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import { AccessGate } from "@/components/AccessGate";
import { EvalDashboard } from "@/components/evaluation/EvalDashboard";
import type { EvalHistoryEntry, EvalMetrics, EvalReport } from "@/components/evaluation/EvalDashboard";
import { getPageViewer, isStaffViewer } from "@/server/page-auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Evaluation dashboard",
  description:
    "Real generated evaluation artifacts for the FixSolution classifier, emergency gate, FoodSafe, agent safety, legal verification and calibration. Staff-only.",
};

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(path.join(process.cwd(), "artifacts", "evaluation", file), "utf8")) as T;
  } catch {
    return null;
  }
}

export default async function EvaluationPage() {
  const viewer = await getPageViewer();
  if (!isStaffViewer(viewer)) return <AccessGate area="evaluation" viewer={viewer} />;

  const metrics = readJson<EvalMetrics>("classification_metrics.json");
  const report = readJson<EvalReport>("benchmark_report.json");
  const history = readJson<EvalHistoryEntry[]>("model_history.json");
  return <EvalDashboard metrics={metrics} report={report} history={history} />;
}
