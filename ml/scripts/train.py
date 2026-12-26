"""Train the inspectable TF-IDF + logistic-regression bootstrap baseline.

Run from the repository root (after prepare_dataset.py):
    python ml/scripts/train.py

Everything written here is measured output of this run. No metric is typed by
hand. The chosen model is selected on validation macro-F1 only; the frozen test
split is used once, after selection, for reporting.
"""
from __future__ import annotations

import hashlib
import json
import platform
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import sklearn
from scipy.optimize import minimize_scalar
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    log_loss,
    precision_recall_fscore_support,
)

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "ml" / "data"
SPLITS = DATA / "splits"
ARTIFACTS = ROOT / "artifacts" / "evaluation"
MODEL_OUT = ROOT / "artifacts" / "model"
C_GRID = [0.5, 1.0, 2.0, 4.0, 8.0]
MODEL_NAME = "tfidf_logreg_bootstrap"
RANDOM_STATE = 42


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - logits.max(axis=1, keepdims=True)
    exp = np.exp(shifted)
    return exp / exp.sum(axis=1, keepdims=True)


def logits_for(model: LogisticRegression, X) -> np.ndarray:
    return X @ model.coef_.T + model.intercept_


def apply_temperature(logits: np.ndarray, temperature: float) -> np.ndarray:
    return softmax(logits / temperature)


def nll(probs: np.ndarray, y: np.ndarray) -> float:
    probs = np.clip(probs, 1e-12, 1.0)
    return float(-np.mean(np.log(probs[np.arange(len(y)), y])))


def fit_temperature(val_logits: np.ndarray, y_val: np.ndarray) -> tuple[float, float, float]:
    before = nll(softmax(val_logits), y_val)

    def objective(t: float) -> float:
        return nll(apply_temperature(val_logits, t), y_val)

    result = minimize_scalar(objective, bounds=(0.05, 10.0), method="bounded", options={"xatol": 1e-6})
    temperature = float(result.x)
    return temperature, before, float(result.fun)


def ece(probs: np.ndarray, y: np.ndarray, n_bins: int = 10) -> dict:
    conf = probs.max(axis=1)
    pred = probs.argmax(axis=1)
    correct = (pred == y).astype(float)
    edges = np.linspace(0.0, 1.0, n_bins + 1)
    bins = []
    ece_value = 0.0
    for i in range(n_bins):
        low, high = edges[i], edges[i + 1]
        if i == n_bins - 1:
            mask = (conf >= low) & (conf <= high)
        else:
            mask = (conf >= low) & (conf < high)
        count = int(mask.sum())
        if count == 0:
            bins.append({"low": round(float(low), 2), "high": round(float(high), 2), "count": 0, "accuracy": None, "confidence": None})
            continue
        acc = float(correct[mask].mean())
        avg_conf = float(conf[mask].mean())
        ece_value += (count / len(y)) * abs(acc - avg_conf)
        bins.append(
            {
                "low": round(float(low), 2),
                "high": round(float(high), 2),
                "count": count,
                "accuracy": round(acc, 4),
                "confidence": round(avg_conf, 4),
            }
        )
    return {"ece": round(float(ece_value), 4), "bins": bins}


def metrics_block(probs: np.ndarray, y: np.ndarray, labels: list[str]) -> dict:
    pred = probs.argmax(axis=1)
    p_macro, r_macro, f_macro, _ = precision_recall_fscore_support(y, pred, labels=list(range(len(labels))), average="macro", zero_division=0)
    p_weighted, r_weighted, f_weighted, _ = precision_recall_fscore_support(y, pred, labels=list(range(len(labels))), average="weighted", zero_division=0)
    p_cls, r_cls, f_cls, support = precision_recall_fscore_support(y, pred, labels=list(range(len(labels))), average=None, zero_division=0)
    per_class = []
    for i, label in enumerate(labels):
        per_class.append(
            {
                "label": label,
                "precision": round(float(p_cls[i]), 4),
                "recall": round(float(r_cls[i]), 4),
                "f1": round(float(f_cls[i]), 4),
                "support": int(support[i]),
            }
        )
    cm = confusion_matrix(y, pred, labels=list(range(len(labels)))).tolist()
    cm_norm = []
    for row in cm:
        total = sum(row)
        cm_norm.append([round(v / total, 4) if total else 0.0 for v in row])
    return {
        "accuracy": round(float(accuracy_score(y, pred)), 4),
        "macro_precision": round(float(p_macro), 4),
        "macro_recall": round(float(r_macro), 4),
        "macro_f1": round(float(f_macro), 4),
        "weighted_precision": round(float(p_weighted), 4),
        "weighted_recall": round(float(r_weighted), 4),
        "weighted_f1": round(float(f_weighted), 4),
        "log_loss": round(float(log_loss(y, np.clip(probs, 1e-12, 1.0), labels=list(range(len(labels))))), 4),
        "nll": round(nll(probs, y), 4),
        "per_class": per_class,
        "confusion_matrix": {"labels": labels, "counts": cm, "row_normalized": cm_norm},
        "per_class_support_min": int(min(support)),
        "per_class_support_max": int(max(support)),
    }


def git_commit() -> str:
    try:
        out = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, stderr=subprocess.DEVNULL, text=True).strip()
        return out
    except Exception:
        return "no-commit-yet"


def main() -> None:
    card = json.loads((SPLITS / "dataset_card.json").read_text(encoding="utf-8"))
    labels = card["labels"]
    train = read_jsonl(SPLITS / "train.jsonl")
    val = read_jsonl(SPLITS / "val.jsonl")
    test = read_jsonl(SPLITS / "test.jsonl")
    ood = read_jsonl(DATA / "ood_stress.jsonl")
    label_to_idx = {label: i for i, label in enumerate(labels)}

    def xy(rows):
        return [r["text"] for r in rows], np.array([label_to_idx[r["label"]] for r in rows], dtype=int)

    X_text_train, y_train = xy(train)
    X_text_val, y_val = xy(val)
    X_text_test, y_test = xy(test)
    X_text_ood, y_ood = xy(ood)

    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    MODEL_OUT.mkdir(parents=True, exist_ok=True)

    candidates = []
    best = None
    for c in C_GRID:
        vectorizer = TfidfVectorizer(
            lowercase=True,
            token_pattern=r"(?u)\b\w\w+\b",
            ngram_range=(1, 2),
            sublinear_tf=True,
            smooth_idf=True,
            norm="l2",
        )
        X_train = vectorizer.fit_transform(X_text_train)
        X_val = vectorizer.transform(X_text_val)
        clf = LogisticRegression(C=c, max_iter=3000, random_state=RANDOM_STATE)
        clf.fit(X_train, y_train)
        val_logits = logits_for(clf, X_val)
        val_pred = val_logits.argmax(axis=1)
        val_macro_f1 = float(f1_score(y_val, val_pred, average="macro", zero_division=0))
        val_acc = float(accuracy_score(y_val, val_pred))
        candidates.append({"C": c, "val_macro_f1": round(val_macro_f1, 4), "val_accuracy": round(val_acc, 4)})
        key = (val_macro_f1, val_acc)
        if best is None or key > best["key"]:
            best = {"key": key, "C": c, "vectorizer": vectorizer, "clf": clf, "val_logits": val_logits}

    assert best is not None
    vectorizer: TfidfVectorizer = best["vectorizer"]
    clf: LogisticRegression = best["clf"]
    temperature, val_nll_before, val_nll_after = fit_temperature(best["val_logits"], y_val)

    X_test = vectorizer.transform(X_text_test)
    test_logits = logits_for(clf, X_test)
    test_probs_raw = softmax(test_logits)
    test_probs_cal = apply_temperature(test_logits, temperature)

    val_probs_raw = softmax(best["val_logits"])
    val_probs_cal = apply_temperature(best["val_logits"], temperature)
    val_metrics_raw = metrics_block(val_probs_raw, y_val, labels)
    val_metrics_cal = metrics_block(val_probs_cal, y_val, labels)
    val_metrics_raw["calibration"] = ece(val_probs_raw, y_val)
    val_metrics_cal["calibration"] = ece(val_probs_cal, y_val)

    test_metrics_raw = metrics_block(test_probs_raw, y_test, labels)
    test_metrics_cal = metrics_block(test_probs_cal, y_test, labels)
    test_metrics_raw["calibration"] = ece(test_probs_raw, y_test)
    test_metrics_cal["calibration"] = ece(test_probs_cal, y_test)

    # Threshold slice: accuracy/coverage of high-confidence predictions on test.
    conf = test_probs_cal.max(axis=1)
    pred = test_probs_cal.argmax(axis=1)
    thresholds = [0.4, 0.5, 0.55, 0.6, 0.7, 0.8, 0.9]
    threshold_slice = []
    for t in thresholds:
        mask = conf >= t
        covered = int(mask.sum())
        threshold_slice.append(
            {
                "threshold": t,
                "coverage": round(covered / len(y_test), 4),
                "covered": covered,
                "accuracy_on_covered": round(float((pred[mask] == y_test[mask]).mean()), 4) if covered else None,
            }
        )

    # OOD stress slice (never used to choose anything).
    X_ood = vectorizer.transform(X_text_ood)
    ood_probs = apply_temperature(logits_for(clf, X_ood), temperature)
    ood_metrics = metrics_block(ood_probs, y_ood, labels)
    ood_metrics["calibration"] = ece(ood_probs, y_ood)

    # Failed predictions on the frozen test split.
    test_rows = test
    failed = []
    for i, row in enumerate(test_rows):
        pred_idx = int(pred[i])
        if pred_idx != int(y_test[i]):
            failed.append(
                {
                    "id": row["id"],
                    "text": row["text"],
                    "true_label": row["label"],
                    "predicted_label": labels[pred_idx],
                    "confidence": round(float(conf[i]), 4),
                }
            )

    version_hash = hashlib.sha256(
        json.dumps(
            {
                "dataset": card["dataset_version"],
                "C": best["C"],
                "temperature": temperature,
                "vocab": vectorizer.get_feature_names_out().tolist(),
            },
            sort_keys=True,
        ).encode("utf-8")
    ).hexdigest()[:8]
    model_version = f"{MODEL_NAME}-{version_hash}"
    feature_names = vectorizer.get_feature_names_out().tolist()
    export = {
        "model_name": MODEL_NAME,
        "model_version": model_version,
        "taxonomy_version": card["taxonomy_version"],
        "dataset_version": card["dataset_version"],
        "dataset_synthetic": True,
        "ngram_range": [1, 2],
        "token_pattern": r"(?u)\b\w\w+\b",
        "sublinear_tf": True,
        "smooth_idf": True,
        "norm": "l2",
        "labels": labels,
        "temperature": temperature,
        "C": best["C"],
        "vocabulary": {term: i for i, term in enumerate(feature_names)},
        "idf": [round(float(x), 10) for x in vectorizer.idf_],
        "coef": [[round(float(x), 10) for x in row] for row in clf.coef_.tolist()],
        "intercept": [round(float(x), 10) for x in clf.intercept_.tolist()],
        "decision_threshold": 0.55,
        "known_limitations": [
            "Synthetic authored bootstrap corpus; not real-world accuracy.",
            "Linear TF-IDF model cannot generalise reliably to unseen languages, slang or complex narratives.",
            "21 classes, only 3 frozen test examples per class.",
        ],
    }
    (MODEL_OUT / "classifier_export.json").write_text(json.dumps(export, ensure_ascii=False) + "\n", encoding="utf-8")

    metrics = {
        "run_at": datetime.now(timezone.utc).isoformat(),
        "model_name": MODEL_NAME,
        "model_version": model_version,
        "dataset_version": card["dataset_version"],
        "dataset_synthetic": True,
        "taxonomy_version": card["taxonomy_version"],
        "split_policy": "grouped by group_id; stratified; seed 42; frozen test",
        "selected_on": "validation macro_f1",
        "candidate_C": candidates,
        "selected_C": best["C"],
        "temperature": round(temperature, 6),
        "decision_threshold": 0.55,
        "counts": {"train": len(train), "val": len(val), "test": len(test), "ood_stress": len(ood), "classes": len(labels)},
        "labels": labels,
        "validation": {
            "before_calibration": val_metrics_raw,
            "after_calibration": val_metrics_cal,
            "nll_before": round(val_nll_before, 4),
            "nll_after": round(val_nll_after, 4),
        },
        "test": {
            "before_calibration": test_metrics_raw,
            "after_calibration": test_metrics_cal,
        },
        "ood_stress": ood_metrics,
        "threshold_slice_test": threshold_slice,
        "failed_predictions_test": failed,
        "artifacts": {
            "vectorizer_features": len(feature_names),
            "export_sha256": hashlib.sha256((MODEL_OUT / "classifier_export.json").read_bytes()).hexdigest(),
        },
        "environment": {
            "python": platform.python_version(),
            "platform": platform.platform(),
            "sklearn": sklearn.__version__,
            "numpy": np.__version__,
        },
        "git_commit": git_commit(),
        "command": "python ml/scripts/train.py",
        "limitations": export["known_limitations"],
    }
    (ARTIFACTS / "classification_metrics.json").write_text(json.dumps(metrics, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (MODEL_OUT / "model_card.json").write_text(
        json.dumps(
            {
                "model_name": MODEL_NAME,
                "model_version": model_version,
                "dataset_version": card["dataset_version"],
                "dataset_synthetic": True,
                "intended_use": "Engineering bootstrap baseline and decision-policy demonstration; provisional issue triage only.",
                "not_intended_for": "High-stakes eligibility, legal or emergency decisions; emergency routing uses separate deterministic rules.",
                "train_counts": metrics["counts"],
                "selected_C": best["C"],
                "temperature": round(temperature, 6),
                "test_macro_f1_calibrated": test_metrics_cal["macro_f1"],
                "test_accuracy_calibrated": test_metrics_cal["accuracy"],
                "limitations": export["known_limitations"],
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )

    summary = {
        "model_version": model_version,
        "C": best["C"],
        "temperature": round(temperature, 4),
        "val_macro_f1": val_metrics_cal["macro_f1"],
        "test_macro_f1": test_metrics_cal["macro_f1"],
        "test_accuracy": test_metrics_cal["accuracy"],
        "test_ece_before": test_metrics_raw["calibration"]["ece"],
        "test_ece_after": test_metrics_cal["calibration"]["ece"],
        "ood_macro_f1": ood_metrics["macro_f1"],
        "failed_test": len(failed),
    }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
