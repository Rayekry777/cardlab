"""Run with python -m pipeline; stdlib orchestration plus strict Pillow decoding."""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from .assets import prepare
from .core import build, human_review, ingest, publish, report
from .evidence import ingest_evidence, review_evidence
from .security import PipelineError, SourceRegistry
from .storage import Store


def parser():
    result = argparse.ArgumentParser(description="CardLab offline provenance and release pipeline")
    result.add_argument("--data-dir", default=os.environ.get("CARDLAB_DATA_DIR", "var/cardlab"))
    result.add_argument("--sources", default=os.environ.get("CARDLAB_SOURCES", str(Path(__file__).with_name("sources.json"))))
    commands = result.add_subparsers(dest="command", required=True)
    load = commands.add_parser("ingest", help="Import a permitted CSV/JSON source and immutable originals")
    load.add_argument("--input", required=True)
    load.add_argument("--source", required=True)
    prep = commands.add_parser("prepare", help="Prepare bounded records; missing optional engines quarantine")
    prep.add_argument("--limit", type=int, default=100)
    prep.add_argument("--opencv", action="store_true")
    prep.add_argument("--require-ocr", action="store_true")
    prep.add_argument("--vision", action="store_true")
    prep.add_argument("--generate", choices=("texture", "mask", "derivedVisual", "restoration"))
    review = commands.add_parser("review", help="Record explicit human source identity/rights review")
    review.add_argument("--record", type=int, required=True)
    decision = review.add_mutually_exclusive_group(required=True)
    decision.add_argument("--approve", action="store_true")
    decision.add_argument("--reject", action="store_true")
    review.add_argument("--note", required=True)
    evidence = commands.add_parser("ingest-evidence", help="Retain official/assumption source documents and exact rule mappings")
    evidence.add_argument("--input", type=Path, required=True)
    evidence.add_argument("--source", required=True)
    evidence_review = commands.add_parser("review-evidence", help="Approve/reject an exact source-document-to-rule mapping once")
    evidence_review.add_argument("--id", type=int, required=True)
    decision = evidence_review.add_mutually_exclusive_group(required=True)
    decision.add_argument("--approve", action="store_true")
    decision.add_argument("--reject", action="store_true")
    evidence_review.add_argument("--note", required=True)
    compile_command = commands.add_parser("build", help="Build an immutable release after schema and provenance checks")
    compile_command.add_argument("--version", required=True)
    compile_command.add_argument("--catalog", type=Path, required=True)
    compile_command.add_argument("--rules", type=Path, required=True)
    compile_command.add_argument("--dry-run", action="store_true")
    for name in ("publish", "rollback"):
        release = commands.add_parser(name, help="Atomically switch the local real-data manifest")
        release.add_argument("--version", required=True)
        release.add_argument("--dry-run", action="store_true")
    commands.add_parser("report", help="Write a review/source/release status report")
    commands.add_parser("gallery", help="Export approved NBA artwork, thumbnails and the checklist coverage report")
    commands.add_parser("art-quality", help="Verify each local NBA image and rebuild the per-side artwork quality report")
    private = commands.add_parser("private-gallery", help="Import reviewed physical NBA card fronts, backs and local restorations")
    private.add_argument("--input", type=Path, required=True, help="Local JSON manifest or directory containing cards.json")
    private.add_argument("--dry-run", action="store_true", help="Verify scans without changing the local gallery")
    restore = commands.add_parser("repair-card", help="Prepare a masked edit or composite a reviewed image edit")
    restore.add_argument("--scan", type=Path, required=True)
    restore.add_argument("--mask", type=Path, required=True)
    restore.add_argument("--out", type=Path, required=True, help="Edit input directory, or destination PNG with --candidate")
    restore.add_argument("--candidate", type=Path, help="Image edit in the same crop as the scan")
    scheduled = commands.add_parser("scheduled-dry-run", help="Review-only monthly job; needs an explicit permitted local source bundle")
    scheduled.add_argument("--config", type=Path, required=True)
    monthly = commands.add_parser("monthly-update", help="Incrementally ingest/review/build/publish using a complete configured monthly job")
    monthly.add_argument("--config", type=Path, required=True)
    monthly.add_argument("--dry-run", action="store_true")
    return result


def main(argv=None):
    args = parser().parse_args(argv)
    store = None
    try:
        if args.command == "repair-card":
            from .local_repair import assemble_repair, repair_inputs
            result = (assemble_repair(args.scan, args.mask, args.candidate, args.out) if args.candidate
                      else repair_inputs(args.scan, args.mask, args.out))
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0
        if args.command == "private-gallery":
            from .private_gallery import import_private_gallery
            result = import_private_gallery(args.input, dry_run=args.dry_run)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0
        registry = SourceRegistry(Path(args.sources))
        store = Store(Path(args.data_dir))
        if args.command == "ingest":
            result = ingest(store, registry, args.input, args.source)
        elif args.command == "prepare":
            if not 1 <= args.limit <= 10000:
                raise PipelineError("Prepare limit must be 1-10000")
            result = prepare(store, registry, args.limit, use_opencv=args.opencv, require_ocr=args.require_ocr, use_vision=args.vision, generate_kind=args.generate)
        elif args.command == "review":
            result = human_review(store, registry, args.record, args.approve, args.note)
        elif args.command == "ingest-evidence":
            result = ingest_evidence(store, registry, args.input, args.source)
        elif args.command == "review-evidence":
            result = review_evidence(store, registry, args.id, args.approve, args.note)
        elif args.command == "build":
            result = build(store, registry, args.version, args.catalog, args.rules, args.dry_run)
        elif args.command in ("publish", "rollback"):
            result = publish(store, registry, args.version, args.dry_run, args.command == "rollback")
        elif args.command == "gallery":
            from .gallery import export_gallery
            result = export_gallery(store, registry)
        elif args.command == "art-quality":
            from .art_quality import audit_art_quality
            result = audit_art_quality()
        elif args.command == "monthly-update":
            from .monthly import run
            result = run(store, registry, args.config, args.dry_run)
        elif args.command == "scheduled-dry-run":
            from .security import read_json
            configuration = read_json(args.config)
            if not isinstance(configuration, dict) or not isinstance(configuration.get("jobs"), list) or not configuration["jobs"]:
                raise PipelineError("Monthly dry-run requires configured permitted source jobs; none are supplied")
            results = []
            base = args.config.resolve().parent
            for job in configuration["jobs"]:
                # Scheduled execution never calls AI, approves records, or publishes.
                registry.get(job["source"])
                value = job["input"]
                if not value.startswith(("https://", "http://")):
                    value = str(base / value)
                results.append(ingest(store, registry, value, job["source"]))
            result = {"dryRun": True, "ingests": results, "preparation": prepare(store, registry, 100), "report": report(store, registry)}
        else:
            result = report(store, registry)
        print(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False))
        return 0
    except PipelineError as exc:
        if store:
            store.audit("command-failed", {"command": args.command, "reason": str(exc)})
        print("CardLab pipeline: " + str(exc), file=sys.stderr)
        return 1
    except (OSError, ValueError, KeyError, TypeError) as exc:
        # Never echo raw exception text: it may contain a provider key or private path.
        if store:
            store.audit("command-failed", {"command": args.command, "reason": type(exc).__name__})
        print("CardLab pipeline: invalid input, missing file, or filesystem operation failed", file=sys.stderr)
        return 1
    finally:
        if store:
            store.close()


if __name__ == "__main__":
    raise SystemExit(main())
