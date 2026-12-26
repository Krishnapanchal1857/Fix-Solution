"""Validate, deduplicate and group-split the authored synthetic bootstrap corpus.

Run from the repository root:
    python ml/scripts/prepare_dataset.py

Outputs (generated, do not hand-edit):
    ml/data/splits/train.jsonl, val.jsonl, test.jsonl
    ml/data/splits/dataset_card.json
"""
from __future__ import annotations

import hashlib
import json
import platform
import random
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "ml" / "data"
SPLITS = DATA / "splits"
SEED = 42
VAL_GROUPS_PER_LABEL = 1
TEST_GROUPS_PER_LABEL = 1


def normalise(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def main() -> None:
    taxonomy = json.loads((ROOT / "src" / "knowledge" / "taxonomy.json").read_text(encoding="utf-8"))
    labels = [c["id"] for c in taxonomy["categories"]]
    rows = [
        json.loads(line)
        for line in (DATA / "seed_corpus.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]

    errors: list[str] = []
    seen_text: dict[str, tuple[str, str]] = {}
    clean_rows: list[dict[str, object]] = []
    for row in rows:
        for key in ("id", "text", "label", "group_id", "language", "synthetic", "source"):
            if key not in row:
                errors.append(f"{row.get('id', '?')}: missing {key}")
        if row.get("label") not in labels:
            errors.append(f"{row.get('id')}: unknown label {row.get('label')}")
        text = str(row.get("text", "")).strip()
        if len(text) < 8:
            errors.append(f"{row.get('id')}: text too short")
        if row.get("synthetic") is not True:
            errors.append(f"{row.get('id')}: bootstrap corpus must be marked synthetic")
        norm = normalise(text)
        if norm in seen_text:
            prev_label, prev_id = seen_text[norm]
            if prev_label != row["label"]:
                errors.append(f"conflicting labels for duplicate text: {prev_id} vs {row['id']}")
            continue
        seen_text[norm] = (str(row["label"]), str(row["id"]))
        clean_rows.append(row)

    # Grouped, stratified split: all variants of a pattern stay in one split.
    groups_by_label: dict[str, dict[str, list[dict[str, object]]]] = defaultdict(lambda: defaultdict(list))
    for row in clean_rows:
        groups_by_label[str(row["label"])][str(row["group_id"])].append(row)

    rng = random.Random(SEED)
    split_rows: dict[str, list[dict[str, object]]] = {"train": [], "val": [], "test": []}
    group_manifest: dict[str, str] = {}
    for label in labels:
        group_ids = sorted(groups_by_label[label].keys())
        rng.shuffle(group_ids)
        if len(group_ids) < VAL_GROUPS_PER_LABEL + TEST_GROUPS_PER_LABEL + 1:
            errors.append(f"{label}: not enough groups for a leak-free split")
            continue
        val_ids = set(group_ids[:VAL_GROUPS_PER_LABEL])
        test_ids = set(group_ids[VAL_GROUPS_PER_LABEL : VAL_GROUPS_PER_LABEL + TEST_GROUPS_PER_LABEL])
        for gid in group_ids:
            split = "val" if gid in val_ids else "test" if gid in test_ids else "train"
            group_manifest[gid] = split
            for row in groups_by_label[label][gid]:
                split_rows[split].append(row)

    if errors:
        print("Dataset validation failed:", file=sys.stderr)
        for e in errors:
            print(" -", e, file=sys.stderr)
        raise SystemExit(1)

    SPLITS.mkdir(parents=True, exist_ok=True)
    for split, items in split_rows.items():
        with (SPLITS / f"{split}.jsonl").open("w", encoding="utf-8", newline="\n") as f:
            for row in items:
                f.write(json.dumps(row, ensure_ascii=False, sort_keys=True) + "\n")

    corpus_bytes = (DATA / "seed_corpus.jsonl").read_bytes()
    corpus_sha = hashlib.sha256(corpus_bytes).hexdigest()
    dataset_version = f"fixsolution-bootstrap-v1-{corpus_sha[:8]}"
    card = {
        "dataset_version": dataset_version,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "synthetic": True,
        "source": "ml/data/seed_corpus.jsonl (authored engineering bootstrap; not collected from users)",
        "label_count": len(labels),
        "labels": labels,
        "taxonomy_version": taxonomy["version"],
        "counts": {
            "total": len(clean_rows),
            "train": len(split_rows["train"]),
            "val": len(split_rows["val"]),
            "test": len(split_rows["test"]),
            "duplicates_removed": len(rows) - len(clean_rows),
            "duplicate_texts_dropped": len(rows) - len(clean_rows),
        },
        "per_label": {
            label: {
                split: sum(1 for r in split_rows[split] if r["label"] == label) for split in split_rows
            }
            for label in labels
        },
        "group_split": {
            "policy": "group_id isolated; stratified; fixed seed",
            "seed": SEED,
            "val_groups_per_label": VAL_GROUPS_PER_LABEL,
            "test_groups_per_label": TEST_GROUPS_PER_LABEL,
            "groups": group_manifest,
        },
        "corpus_sha256": corpus_sha,
        "known_limitations": [
            "Authored synthetic sentences written for pipeline validation, not real user reports.",
            "Not representative of Mumbai, Maharashtra or India; no demographic or dialect sampling.",
            "No independent annotator agreement; groups were written by the same authors as the taxonomy.",
            "Small test set: 3 examples per class; confidence intervals would be wide.",
            "OOD stress file uses Romanised Hindi and is reported separately, never merged into test metrics.",
        ],
        "taxonomy_sha256": hashlib.sha256(
            (ROOT / "src" / "knowledge" / "taxonomy.json").read_bytes()
        ).hexdigest(),
        "environment": {
            "python": platform.python_version(),
            "platform": platform.platform(),
        },
    }
    (SPLITS / "dataset_card.json").write_text(json.dumps(card, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    # Keep the canonical copy in the source-controlled data directory too.
    (DATA / "dataset_card.json").write_text(json.dumps(card, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(
        f"{dataset_version}: train={len(split_rows['train'])} val={len(split_rows['val'])} "
        f"test={len(split_rows['test'])} labels={len(labels)}"
    )


if __name__ == "__main__":
    main()
