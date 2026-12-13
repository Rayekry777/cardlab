"""Configured end-to-end monthly update, with incremental review and last-good safety."""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from .assets import prepare
from .core import build, ingest, publish, report
from .evidence import ingest_evidence
from .security import PipelineError, canonical, digest, read_json
from .storage import atomic_write


def run(store, registry, config_path: Path, dry_run=False):
    configuration = read_json(config_path)
    if not isinstance(configuration, dict) or not isinstance(configuration.get("jobs"), list) or not configuration["jobs"] or not isinstance(configuration.get("release"), dict):
        raise PipelineError("Monthly update requires permitted source jobs and a complete release configuration")
    base = config_path.resolve().parent
    def local(value):
        if not isinstance(value, str) or not value:
            raise PipelineError("Monthly configuration contains a missing input path")
        return base / value
    release = configuration["release"]
    catalog, rules = local(release.get("catalog")), local(release.get("rules"))
    options = configuration.get("prepare", {})
    if not isinstance(options, dict) or type(options.get("limit", 1000)) is not int or not 1 <= options.get("limit", 1000) <= 10000 or options.get("generate") not in (None, "texture", "mask", "derivedVisual", "restoration"):
        raise PipelineError("Monthly prepare configuration is invalid")
    lock = store.root / ".monthly-update.lock"
    try:
        handle = lock.open("x")
    except FileExistsError as exc:
        raise PipelineError("A monthly update is already running; inspect the lock before restarting") from exc
    try:
        handle.close()
        results = []
        for job in configuration["jobs"]:
            source = registry.get(job["source"])
            value = job["input"]
            if not isinstance(value, str):
                raise PipelineError("Monthly job input must be a local bundle or permitted HTTPS URL")
            if not value.startswith(("https://", "http://")):
                value = str(local(value))
            results.append(ingest(store, registry, value, source["id"]))
        evidence_results = []
        for job in configuration.get("evidence", []):
            imported = ingest_evidence(store, registry, local(job["input"]), job["source"])
            evidence_results.append(imported)
            if any(claim["status"] != "approved" for claim in imported["claims"]):
                raise PipelineError("Monthly official source mappings are not approved; current release was retained")
        preparation = prepare(store, registry, options.get("limit", 1000), use_opencv=bool(options.get("opencv", False)), require_ocr=bool(options.get("requireOcr", False)), use_vision=False if dry_run else options.get("vision", True) is True, generate_kind=None if dry_run else options.get("generate"))
        if preparation["quarantine"]:
            raise PipelineError("Monthly source preparation quarantined records; current release was retained")
        fingerprint = digest(canonical({"catalogSha256": digest(catalog.read_bytes()), "rulesSha256": digest(rules.read_bytes()), "sources": registry.document}))
        state_path = store.root / "monthly" / "last-success.json"
        current_path = store.root / "public" / "data" / "current.json"
        state = read_json(state_path) if state_path.exists() else {}
        current = read_json(current_path) if current_path.exists() else {}
        if state.get("inputFingerprint") == fingerprint and state.get("version") == current.get("version") and state.get("sha256") == current.get("sha256"):
            # Verify existing immutable bytes and rights even when inputs are unchanged.
            publish(store, registry, current["version"], dry_run=True)
            store.audit("monthly-unchanged", {"version": current["version"], "inputFingerprint": fingerprint})
            return {"status": "unchanged", "dryRun": dry_run, "version": current["version"], "ingests": results, "report": report(store, registry)}
        utc = datetime.now(timezone.utc)
        template = release.get("version", "monthly-{timestamp}-{contentHash}")
        if not isinstance(template, str):
            raise PipelineError("Monthly version must be a string template")
        try:
            version = template.format(date=utc.strftime("%Y-%m-%d"), month=utc.strftime("%Y-%m"), timestamp=utc.strftime("%Y%m%dT%H%M%S%fZ"), contentHash=fingerprint[:12])
        except (ValueError, KeyError, IndexError) as exc:
            raise PipelineError("Monthly version accepts only date/month/timestamp/contentHash placeholders") from exc
        should_publish = release.get("publish") is True and not dry_run
        metadata = build(store, registry, version, catalog, rules, dry_run=dry_run)
        if should_publish:
            manifest = publish(store, registry, version)
            atomic_write(state_path, canonical({"inputFingerprint": fingerprint, "version": version, "sha256": manifest["sha256"]}))
        else:
            manifest = None
        result = {"status": "published" if should_publish else "dry-run" if dry_run else "built", "dryRun": dry_run, "version": version, "ingests": results, "preparation": preparation, "evidence": evidence_results, "release": metadata, "manifest": manifest}
        store.audit("monthly-update", {"version": version, "status": result["status"]})
        result["report"] = report(store, registry)
        return result
    finally:
        lock.unlink(missing_ok=True)
