"""Copy the generated linear model into the Next.js source tree.

Run from the repository root (after train.py):
    python ml/scripts/export_ts_model.py

The TypeScript runtime reads JSON (not Python pickle) and re-implements the
same tokenisation/TF-IDF transform. tests/unit/classifier-parity.test.ts checks
probabilities against Python's generated golden outputs.
"""
from __future__ import annotations

import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "artifacts" / "model" / "classifier_export.json"
TARGET_DIR = ROOT / "src" / "knowledge" / "model"
TARGET = TARGET_DIR / "classifier.json"
MANIFEST = TARGET_DIR / "manifest.json"


def main() -> None:
    if not SOURCE.exists():
        print("Missing artifacts/model/classifier_export.json — run train.py first.", file=sys.stderr)
        raise SystemExit(1)
    payload = SOURCE.read_bytes()
    TARGET_DIR.mkdir(parents=True, exist_ok=True)
    TARGET.write_bytes(payload)
    export = json.loads(payload)
    digest = hashlib.sha256(payload).hexdigest()
    manifest = {
        "model_version": export["model_version"],
        "dataset_version": export["dataset_version"],
        "dataset_synthetic": True,
        "taxonomy_version": export["taxonomy_version"],
        "sha256": digest,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "export_command": "python ml/scripts/export_ts_model.py",
        "note": "Generated file. Do not hand-edit. Retrain with ml/scripts/train.py and re-export.",
    }
    MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Exported {export['model_version']} -> {TARGET.relative_to(ROOT)} sha256={digest[:16]}…")


if __name__ == "__main__":
    main()
