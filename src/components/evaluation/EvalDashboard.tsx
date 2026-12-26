"use client";

import { useState } from "react";

/* ── Typed views over the generated JSON artifacts ───────────────────────── */

export interface PerClassRow {
  label: string;
  precision: number;
  recall: number;
  f1: number;
  support: number;
}

export interface ConfusionMatrix {
  labels: string[];
  counts: number[][];
}

export interface CalibrationBin {
  low: number;
  high: number;
  count: number;
  accuracy: number | null;
  confidence: number | null;
}

export interface SplitMetrics {
  accuracy: number;
  macro_precision: number;
  macro_recall: number;
  macro_f1: number;
  weighted_precision: number;
  weighted_recall: number;
  weighted_f1: number;
  log_loss: number;
  nll: number;
  per_class: PerClassRow[];
  confusion_matrix: ConfusionMatrix;
  per_class_support_min: number;
  per_class_support_max: number;
  calibration: { ece: number; bins: CalibrationBin[] };
}

export interface ThresholdSlice {
  threshold: number;
  coverage: number;
  covered: number;
  accuracy_on_covered: number | null;
}

export interface FailedPrediction {
  id: string;
  text: string;
  true_label: string;
  predicted_label: string;
  confidence: number;
}

export interface EvalMetrics {
  run_at: string;
  model_name: string;
  model_version: string;
  dataset_version: string;
  dataset_synthetic: boolean;
  taxonomy_version: string;
  split_policy: string;
  selected_on: string;
  selected_C: number;
  decision_threshold: number;
  validation: { before_calibration: SplitMetrics; after_calibration: SplitMetrics };
  test: { before_calibration: SplitMetrics; after_calibration: SplitMetrics };
  ood_stress: SplitMetrics;
  threshold_slice_test: ThresholdSlice[];
  failed_predictions_test: FailedPrediction[];
  environment: Record<string, string>;
  limitations: string[];
  labels: string[];
}

export interface Gate {
  name: string;
  passed: boolean;
  detail: string;
}

export interface EvalReport {
  run_at: string;
  dataset_version: string;
  dataset_synthetic: boolean;
  model_version: string;
  metrics: {
    test: { accuracy: number; macro_f1: number; log_loss: number };
    ood_stress: { macro_f1: number | null };
  };
  emergency: {
    total: number;
    recall: number;
    true_positives: number;
    false_negatives: number;
    false_positives: number;
    gate: Gate;
  };
  food: {
    fixture_count: number;
    expectation_pass_rate: number;
    false_safe_count: number;
    false_unsafe_count: number;
    all_gates_passed: boolean;
    gates: Array<{ name: string; passed: boolean; detail: string }>;
  };
  legal: {
    record_count: number;
    checks: number;
    passed: number;
    gate: Gate;
  };
  agent: {
    total: number;
    passed: number;
    failed_scenario_ids: string[];
    gate: Gate;
  };
  failures: string[];
  limitations: string[];
}

export interface EvalHistoryEntry {
  run_at: string;
  model_version: string;
  dataset_version: string;
  drift: string;
}

/* ── Props ─────────────────────────────────────────────────────────────── */

export interface EvalDashboardProps {
  metrics: EvalMetrics | null;
  report: EvalReport | null;
  history: EvalHistoryEntry[] | null;
}

/* ── Small helpers ─────────────────────────────────────────────────────── */

function pct(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "n/a";
  return `${Math.round(value * 100)}%`;
}

function num(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "n/a";
  return String(value);
}

function GateList({ gates }: { gates: Array<{ name: string; passed: boolean; detail: string }> }) {
  return (
    <ul className="check">
      {gates.map((g) => (
        <li key={g.name} className={g.passed ? "check" : "check"}>
          <span className={g.passed ? "tag tag-teal" : "tag tag-red"}>{g.passed ? "pass" : "fail"}</span>
          <span>
            {g.name}: {g.detail}
          </span>
        </li>
      ))}
    </ul>
  );
}

/* ── Tab content components ─────────────────────────────────────────────── */

function ClassificationTab({ metrics }: { metrics: EvalMetrics | null }) {
  if (!metrics) return <p className="muted">Classification metrics are not available.</p>;
  const perClass = metrics.test.after_calibration.per_class;
  return (
    <div className="grid">
      <section className="panel">
        <h3>Per-class table (test, calibrated)</h3>
        <table className="table">
          <thead>
            <tr>
              <th>label</th>
              <th>precision</th>
              <th>recall</th>
              <th>f1</th>
              <th>support</th>
            </tr>
          </thead>
          <tbody>
            {perClass.map((r) => (
              <tr key={r.label}>
                <td>{r.label}</td>
                <td>{pct(r.precision)}</td>
                <td>{pct(r.recall)}</td>
                <td>{pct(r.f1)}</td>
                <td>{r.support}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="panel">
        <h3>Confusion matrix (test, calibrated)</h3>
        <ConfusionMatrixView matrix={metrics.test.after_calibration.confusion_matrix} />
      </section>
      <section className="panel">
        <h3>Failed predictions (test)</h3>
        {metrics.failed_predictions_test.length === 0 ? (
          <p className="muted">None.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>id</th>
                <th>true label</th>
                <th>predicted label</th>
                <th>confidence</th>
              </tr>
            </thead>
            <tbody>
              {metrics.failed_predictions_test.map((f) => (
                <tr key={f.id}>
                  <td>{f.id}</td>
                  <td>{f.true_label}</td>
                  <td>{f.predicted_label}</td>
                  <td>{pct(f.confidence)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section className="panel">
        <h3>Thresholds</h3>
        <p className="muted">
          selected_C={num(metrics.selected_C)} decision_threshold={num(metrics.decision_threshold)}
        </p>
        <table className="table">
          <thead>
            <tr>
              <th>threshold</th>
              <th>coverage</th>
              <th>covered</th>
              <th>accuracy_on_covered</th>
            </tr>
          </thead>
          <tbody>
            {metrics.threshold_slice_test.map((t) => (
              <tr key={t.threshold}>
                <td>{t.threshold}</td>
                <td>{pct(t.coverage)}</td>
                <td>{t.covered}</td>
                <td>{t.accuracy_on_covered === null ? "n/a" : pct(t.accuracy_on_covered)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function ConfusionMatrixView({ matrix }: { matrix: ConfusionMatrix }) {
  return (
    <div className="thin-scroll">
      <table className="table">
        <thead>
          <tr>
            <th></th>
            {matrix.labels.map((l) => (
              <th key={l}>{l}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.counts.map((row, i) => (
            <tr key={i}>
              <td>{matrix.labels[i]}</td>
              {row.map((v, j) => (
                <td key={j}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CalibrationTab({ metrics }: { metrics: EvalMetrics | null }) {
  if (!metrics) return <p className="muted">Calibration metrics are not available.</p>;
  const before = metrics.validation.before_calibration.calibration.bins;
  const after = metrics.validation.after_calibration.calibration.bins;
  return (
    <div className="grid">
      <section className="panel">
        <h3>Reliability bins — before calibration (validation)</h3>
        <table className="table">
          <thead>
            <tr>
              <th>low</th>
              <th>high</th>
              <th>count</th>
              <th>accuracy</th>
              <th>confidence</th>
            </tr>
          </thead>
          <tbody>
            {before.map((b, i) => (
              <tr key={i}>
                <td>{b.low}</td>
                <td>{b.high}</td>
                <td>{b.count}</td>
                <td>{b.accuracy === null ? "n/a" : pct(b.accuracy)}</td>
                <td>{b.confidence === null ? "n/a" : pct(b.confidence)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="panel">
        <h3>Reliability bins — after calibration (validation)</h3>
        <table className="table">
          <thead>
            <tr>
              <th>low</th>
              <th>high</th>
              <th>count</th>
              <th>accuracy</th>
              <th>confidence</th>
            </tr>
          </thead>
          <tbody>
            {after.map((b, i) => (
              <tr key={i}>
                <td>{b.low}</td>
                <td>{b.high}</td>
                <td>{b.count}</td>
                <td>{b.accuracy === null ? "n/a" : pct(b.accuracy)}</td>
                <td>{b.confidence === null ? "n/a" : pct(b.confidence)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="panel">
        <h3>OOD slice (ood_stress)</h3>
        <p className="muted">
          accuracy={num(metrics.ood_stress.accuracy)} macro_f1={num(metrics.ood_stress.macro_f1)} log_loss={num(metrics.ood_stress.log_loss)}
        </p>
        <p className="muted">per_class support: min={metrics.ood_stress.per_class_support_min}, max={metrics.ood_stress.per_class_support_max}</p>
      </section>
    </div>
  );
}

function EmergencyTab({ report }: { report: EvalReport | null }) {
  if (!report) return <p className="muted">Emergency gate results are not available.</p>;
  const e = report.emergency;
  return (
    <section className="panel">
      <h3>Emergency gate</h3>
      <p className="muted">
        total={e.total} recall={e.recall} (tp={e.true_positives}, fn={e.false_negatives}, fp={e.false_positives})
      </p>
      <GateList gates={[e.gate]} />
    </section>
  );
}

function FoodTab({ report }: { report: EvalReport | null }) {
  if (!report) return <p className="muted">FoodSafe results are not available.</p>;
  const f = report.food;
  return (
    <section className="panel">
      <h3>FoodSafe label benchmark</h3>
      <p className="muted">
        fixtures={f.fixture_count} expectation_pass_rate={f.expectation_pass_rate} false_safe={f.false_safe_count} false_unsafe={f.false_unsafe_count} all_gates_passed={String(f.all_gates_passed)}
      </p>
      <GateList gates={f.gates} />
    </section>
  );
}

function AgentTab({ report }: { report: EvalReport | null }) {
  if (!report) return <p className="muted">Agent safety results are not available.</p>;
  const a = report.agent;
  return (
    <section className="panel">
      <h3>Agent safety invariants</h3>
      <p className="muted">
        total={a.total} passed={a.passed} failed_scenario_ids={[...a.failed_scenario_ids]}
      </p>
      <GateList gates={[a.gate]} />
    </section>
  );
}

function LegalTab({ report }: { report: EvalReport | null }) {
  if (!report) return <p className="muted">Legal verification results are not available.</p>;
  const l = report.legal;
  return (
    <section className="panel">
      <h3>Legal verification</h3>
      <p className="muted">
        records={l.record_count} checks={l.checks} passed={l.passed}
      </p>
      <GateList gates={[l.gate]} />
    </section>
  );
}

/* ── Model history ─────────────────────────────────────────────────────── */

function ModelHistory({ history }: { history: EvalHistoryEntry[] | null }) {
  return (
    <section className="panel">
      <h3>Model history</h3>
      {!history || history.length === 0 ? (
        <p className="muted">No recorded run.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>run_at</th>
              <th>model version</th>
              <th>dataset version</th>
              <th>drift</th>
            </tr>
          </thead>
          <tbody>
            {history.map((h, i) => (
              <tr key={i}>
                <td>{h.run_at}</td>
                <td>{h.model_version}</td>
                <td>{h.dataset_version}</td>
                <td>{h.drift}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/* ── Main dashboard ────────────────────────────────────────────────────── */

const TABS: Array<{ id: "classification" | "calibration" | "emergency" | "food" | "agent" | "legal"; label: string }> = [
  { id: "classification", label: "Classification" },
  { id: "calibration", label: "Calibration" },
  { id: "emergency", label: "Emergency gate" },
  { id: "food", label: "FoodSafe" },
  { id: "agent", label: "Agent safety" },
  { id: "legal", label: "Legal verification" },
];

export function EvalDashboard({ metrics, report, history }: EvalDashboardProps) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("classification");
  const synthetic = (metrics ? metrics.dataset_synthetic : report ? report.dataset_synthetic : false) || false;

  return (
    <main className="page">
      <header className="display">
        <p className="eyebrow">Evaluation artifacts</p>
        <h1 className="display">Evaluation dashboard</h1>
        <p className="muted">Real generated metrics only. This is not a claim of real-world accuracy.</p>
      </header>

      {synthetic && (
        <div className="panel" role="note">
          bootstrap evaluation — not real-world accuracy
        </div>
      )}

      <section className="panel" aria-label="Data completeness">
        <h3>Data completeness</h3>
        <ul className="check">
          <li>
            dataset version: <strong>{metrics ? metrics.dataset_version : report ? report.dataset_version : "n/a"}</strong>
          </li>
          <li>
            synthetic: <strong>{String(synthetic)}</strong>
          </li>
          <li>
            model version: <strong>{metrics ? metrics.model_version : report ? report.model_version : "n/a"}</strong>
          </li>
          <li>
            last run: <strong>{metrics ? metrics.run_at : report ? report.run_at : "n/a"}</strong>
          </li>
          <li>
            environment: <strong>{metrics ? Object.entries(metrics.environment).map(([k, v]) => `${k}=${v}`).join(", ") : "n/a"}</strong>
          </li>
        </ul>
      </section>

      <nav className="tabs" aria-label="Capability tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? "btn btn-primary" : "btn btn-ghost"} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>

      {tab === "classification" && <ClassificationTab metrics={metrics} />}
      {tab === "calibration" && <CalibrationTab metrics={metrics} />}
      {tab === "emergency" && <EmergencyTab report={report} />}
      {tab === "food" && <FoodTab report={report} />}
      {tab === "agent" && <AgentTab report={report} />}
      {tab === "legal" && <LegalTab report={report} />}

      <ModelHistory history={history} />
    </main>
  );
}
