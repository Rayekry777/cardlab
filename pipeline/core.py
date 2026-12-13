"""Ingest, independent review, immutable builds and atomic local publication."""
from __future__ import annotations

import csv
import io
import json
import os
import re
import shutil
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from .assets import image_info
from .evidence import evidence_checks
from .security import PipelineError, SourceRegistry, canonical, digest, fetch_bytes, local_bundle_path, permitted_provenance_url, read_json
from .storage import atomic_write, now
from .validation import release_readiness, validate_dataset


VERSION = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")


def safe_version(version):
    if not isinstance(version, str) or not VERSION.fullmatch(version) or version in (".", ".."):
        raise PipelineError("Version must use 1-80 letters, digits, dots, underscores or hyphens")
    return version


def ingest(store, registry, input_value, source_id):
    source = registry.get(source_id)
    network_input = input_value.startswith(("https://", "http://"))
    if network_input:
        raw = fetch_bytes(input_value, source)
        suffix = Path(urlsplit(input_value).path).suffix.lower()
        base = None
    else:
        registry.local(source_id)
        path = Path(input_value).resolve()
        try:
            if path.stat().st_size > 20_000_000:
                raise PipelineError("Input exceeds the size limit")
            raw = path.read_bytes()
        except OSError as exc:
            raise PipelineError("Input file could not be read") from exc
        suffix, base = path.suffix.lower(), path.parent
    try:
        decoded = raw.decode("utf-8-sig")
        if suffix == ".csv":
            records = list(csv.DictReader(io.StringIO(decoded)))
        elif suffix == ".json":
            document = json.loads(decoded, parse_constant=lambda _: (_ for _ in ()).throw(ValueError("nonfinite JSON")))
            records = document.get("records") if isinstance(document, dict) else document
        else:
            raise PipelineError("Input must be a UTF-8 CSV or JSON file")
    except (UnicodeError, ValueError, csv.Error) as exc:
        raise PipelineError("Input is not valid UTF-8 CSV/JSON") from exc
    if not isinstance(records, list) or not records or len(records) > 100_000 or not all(isinstance(row, dict) for row in records):
        raise PipelineError("Input must contain 1-100000 object records")
    # Remote rows cannot read files from the operator's computer.
    staged = []
    for record in records:
        record = dict(record)
        # This trusted field is populated only by reading a bounded permitted file.
        record.pop("_importedEditableMaskSha256", None)
        record.pop("_importedBackSha256", None)
        image_path = record.get("imagePath")
        image_url = record.get("imageSourceUrl")
        source_url = record.get("sourceUrl") or image_url or ("local-import:" + source_id)
        if not isinstance(source_url, str):
            raise PipelineError("Record sourceUrl must be a string")
        sha = None
        if image_path:
            if base is None:
                raise PipelineError("A remote input may not reference local image files")
            registry.local(source_id)
            if not isinstance(image_path, str):
                raise PipelineError("Record imagePath must be a string")
            candidate = local_bundle_path(base, image_path, source)
            try:
                if candidate.stat().st_size > 20_000_000:
                    raise PipelineError("Image exceeds the size limit")
                sha = store.blob(candidate.read_bytes())
            except OSError as exc:
                raise PipelineError("Image original could not be read") from exc
        elif image_url:
            if not isinstance(image_url, str):
                raise PipelineError("Record imageSourceUrl must be a string")
            sha = store.blob(fetch_bytes(image_url, source))
        if record.get("backImagePath"):
            if base is None:
                raise PipelineError("Remote imports cannot reference local card backs")
            back = local_bundle_path(base, record["backImagePath"], source)
            if back.stat().st_size > 20_000_000:
                raise PipelineError("Card back exceeds the size limit")
            back_bytes = back.read_bytes()
            image_info(back_bytes)
            record["_importedBackSha256"] = store.blob(back_bytes)
        if record.get("editableMaskPath"):
            if base is None:
                raise PipelineError("Remote imports cannot reference local editable masks")
            mask_path = local_bundle_path(base, record["editableMaskPath"], source)
            if mask_path.stat().st_size > 20_000_000:
                raise PipelineError("Editable mask exceeds size limit")
            record["_importedEditableMaskSha256"] = store.blob(mask_path.read_bytes())
        elif record.get("editableMaskSourceUrl"):
            if not isinstance(record["editableMaskSourceUrl"], str):
                raise PipelineError("Editable mask URL must be a string")
            record["_importedEditableMaskSha256"] = store.blob(fetch_bytes(record["editableMaskSourceUrl"], source))
        staged.append((record, sha, source_url))
    input_sha = store.blob(raw)
    snapshot = canonical(source).decode()
    # Re-importing identical source snapshots is idempotent; original remains checked.
    existing = store.db.execute("SELECT id FROM ingests WHERE source_id=? AND input_sha256=? AND source_snapshot=?", (source_id, input_sha, snapshot)).fetchone()
    if existing:
        old = store.db.execute("SELECT original_sha256,payload FROM records WHERE ingest_id=? ORDER BY ordinal", (existing["id"],)).fetchall()
        if [(row["original_sha256"], row["payload"]) for row in old] == [(item[1], canonical(item[0]).decode()) for item in staged]:
            store.audit("ingest-duplicate", {"ingestId": existing["id"], "sourceId": source_id})
            return {"ingestId": existing["id"], "records": len(records), "duplicate": True}
    with store.db:
        cursor = store.db.execute("INSERT INTO ingests(source_id,input_sha256,source_snapshot,created_at) VALUES (?,?,?,?)", (source_id, input_sha, snapshot, now()))
        ingest_id = cursor.lastrowid
        for ordinal, (record, sha, source_url) in enumerate(staged):
            store.db.execute("INSERT INTO records(ingest_id,ordinal,payload,original_sha256,source_url) VALUES (?,?,?,?,?)", (ingest_id, ordinal, canonical(record).decode(), sha, source_url))
    store.audit("ingest", {"ingestId": ingest_id, "sourceId": source_id, "inputSha256": input_sha, "records": len(records)})
    return {"ingestId": ingest_id, "records": len(records), "duplicate": False}


def human_review(store, registry, record_id, approve, note):
    if not isinstance(note, str) or len(note.strip()) < 12:
        raise PipelineError("Review requires a meaningful note (at least 12 characters)")
    row = next((row for row in store.latest_records() if row["id"] == record_id), None)
    if row is None:
        raise PipelineError("Review record does not exist")
    if approve:
        source = registry.get(row["source_id"])
        if source != json.loads(row["source_snapshot"]):
            raise PipelineError("Source registry changed after ingest")
        if row["review_status"] not in ("prepared", "approved") or not row["prepared_json"]:
            raise PipelineError("Only a successfully prepared record can be approved")
        store.original(row["original_sha256"])
    prepared = json.loads(row["prepared_json"]) if row["prepared_json"] else None
    store.review(record_id, "approved" if approve else "rejected", note.strip(), prepared)
    store.audit("human-review", {"recordId": record_id, "status": "approved" if approve else "rejected"})
    return {"recordId": record_id, "status": "approved" if approve else "rejected"}


def asset_records(store, registry):
    result = {}
    for row in store.latest_records():
        if row["review_status"] != "approved" or not row["prepared_json"]:
            continue
        prepared = json.loads(row["prepared_json"])
        payload = json.loads(row["payload"])
        try:
            source = registry.get(row["source_id"])
            if source != json.loads(row["source_snapshot"]):
                continue
            original = store.original(row["original_sha256"])
        except PipelineError:
            continue
        # Image ID can be explicitly assigned; otherwise it is the source card ID.
        asset_id = payload.get("imageAssetId") or payload.get("cardId")
        item = {"row": row, "source": source, "prepared": prepared, "bytes": original, "sha256": row["original_sha256"], "derived": False}
        result.setdefault(asset_id, []).append(item)
        derived = prepared.get("derived")
        if derived:
            target = store.root / "prepared" / derived["file"]
            try:
                data = target.read_bytes()
                if digest(data) == derived["sha256"]:
                    result.setdefault(payload.get("derivedImageAssetId") or str(asset_id) + "-derived", []).append({**item, "bytes": data, "sha256": derived["sha256"], "derived": True})
            except OSError:
                pass
    return result


def provenance_checks(dataset, store, registry):
    errors, selected = [], {}
    candidates = asset_records(store, registry)
    for asset in dataset["imageAssets"]:
        options = candidates.get(asset["id"], [])
        matches = [item for item in options if item["sha256"] == asset["sha256"].lower() and item["row"]["source_url"] == asset["sourceUrl"]]
        if not matches:
            errors.append({"assetId": asset["id"], "reason": "No independently approved immutable original with matching hash and source URL"})
            continue
        matched = matches[-1]
        source = matched["source"]
        if dataset["mode"] == "real":
            if not permitted_provenance_url(asset["sourceUrl"], source) or source.get("purpose") != "real" or source.get("usageBasis") not in ("permission", "license") or asset["usageBasis"] != source["usageBasis"] or asset["rightsCleared"] is not True:
                errors.append({"assetId": asset["id"], "reason": "Asset has no permitted real source/host/usage basis"})
                continue
        if matched["derived"] != (asset["kind"] == "derived-visual"):
            errors.append({"assetId": asset["id"], "reason": "Derived output cannot be presented as a real scan"})
            continue
        if matched["derived"]:
            parent = next((item for item in dataset["imageAssets"] if item["id"] == asset.get("derivedFrom")), None)
            if not parent or parent["sha256"].lower() != matched["row"]["original_sha256"]:
                errors.append({"assetId": asset["id"], "reason": "Derived visual does not reference its immutable source"})
                continue
            derived_metadata = matched["prepared"]["derived"]
            if derived_metadata.get("layer") == "derivedVisual":
                try:
                    from .media import verify_protected_pixels
                    if derived_metadata.get("deterministicComposite") is not True or not derived_metadata.get("editableMaskSha256"):
                        raise PipelineError("Derived card image has no deterministic pixel protection")
                    mask = store.original(derived_metadata["editableMaskSha256"])
                    verify_protected_pixels(store.original(matched["row"]["original_sha256"]), matched["bytes"], mask)
                except PipelineError as exc:
                    errors.append({"assetId": asset["id"], "reason": str(exc)})
                    continue
        try:
            image_info(matched["bytes"])
        except PipelineError as exc:
            errors.append({"assetId": asset["id"], "reason": str(exc)})
            continue
        selected[asset["id"]] = matched
    for card in dataset["cards"]:
        for field in ("imageAssetId", "backImageAssetId"):
            matched = selected.get(card.get(field))
            if not matched:
                continue
            if matched["derived"] and matched["prepared"]["derived"].get("layer") in ("texture", "mask"):
                errors.append({"assetId": card[field], "reason": "An independent texture/mask layer cannot replace a card front or back scan"})
                continue
            identity = matched["prepared"]["sourceIdentity"]
            expected = {"cardId": card["id"], "name": card["name"], "number": card["number"], "language": dataset["product"]["language"], "materialId": card["materialId"]}
            if identity != expected:
                errors.append({"assetId": card[field], "reason": f"Imported source identity differs from catalog card {card['id']}"})
            url_field = "imageUrl" if field == "imageAssetId" else "backImageUrl"
            declared_asset = next(asset for asset in dataset["imageAssets"] if asset["id"] == card[field])
            if card.get(url_field) and card[url_field] != declared_asset["url"]:
                errors.append({"assetId": card[field], "reason": f"Card {url_field} must match its reviewed image asset URL"})
        if dataset["mode"] == "real" and card.get("backImageUrl") and not card.get("backImageAssetId"):
            errors.append({"assetId": card["id"], "reason": "Back image URL has no reviewed asset identity"})
    if dataset["mode"] == "real":
        urls = {asset["url"] for asset in dataset["imageAssets"]}
        for material in dataset["materials"]:
            for field in ("textureUrl", "maskUrl"):
                if material.get(field) and material[field] not in urls:
                    errors.append({"assetId": material["id"], "reason": f"Material {field} is not in the reviewed image manifest"})
    return errors, selected


def diff_datasets(previous, dataset):
    def index(document, key):
        return {item["id"]: item for item in document.get(key, [])}
    changes = {}
    for key in ("cards", "materials", "imageAssets", "evidence"):
        before, after = index(previous or {}, key), index(dataset, key)
        changes[key] = {"added": sorted(after.keys() - before.keys()), "removed": sorted(before.keys() - after.keys()), "changed": sorted(identity for identity in before.keys() & after.keys() if before[identity] != after[identity])}
    changes["rulesChanged"] = (previous or {}).get("rules") != dataset.get("rules")
    changes["previousVersion"] = (previous or {}).get("version")
    return changes


def current_dataset(store):
    manifest_path = store.root / "public" / "data" / "current.json"
    if not manifest_path.exists():
        return None
    manifest = read_json(manifest_path)
    version = safe_version(manifest.get("version"))
    path = store.root / "releases" / version / "dataset.json"
    raw = path.read_bytes()
    if digest(raw) != manifest.get("sha256"):
        raise PipelineError("Current manifest hash does not match its immutable release")
    return json.loads(raw)


def build(store, registry, version, catalog_path, rules_path, dry_run=False):
    safe_version(version)
    target = store.root / "releases" / version
    if target.exists():
        raise PipelineError("Release version already exists; choose a new immutable version")
    catalog_bytes, rules_bytes = catalog_path.read_bytes(), rules_path.read_bytes()
    dataset = read_json(catalog_path)
    rules_document = read_json(rules_path)
    if not isinstance(dataset, dict) or not isinstance(rules_document, dict):
        raise PipelineError("Catalog and rules inputs must be JSON objects")
    dataset["version"] = version
    if "rules" in rules_document:
        for key in ("rules", "evidence", "coverage"):
            if key in rules_document:
                dataset[key] = rules_document[key]
    else:
        dataset["rules"] = rules_document
    validation = validate_dataset(dataset)
    missing, selected = [], {}
    readiness, evidence_snapshots = [], []
    if not validation:
        missing, selected = provenance_checks(dataset, store, registry)
        if dataset["mode"] == "real":
            readiness = release_readiness(dataset)
            evidence_errors, evidence_snapshots = evidence_checks(store, registry, dataset)
            readiness.extend(evidence_errors)
    report = {"version": version, "dryRun": dry_run, "schemaErrors": validation, "releaseErrors": readiness, "missingAssets": missing, "ready": not validation and not readiness and not missing}
    report_path = store.root / "reports" / version
    atomic_write(report_path / "missing-assets.json", canonical(report))
    if not validation:
        atomic_write(report_path / "diff.json", canonical(diff_datasets(current_dataset(store), dataset)))
    store.audit("build-dry-run" if dry_run else "build-check", {"version": version, "ready": report["ready"], "schemaErrorCount": len(validation), "releaseErrorCount": len(readiness), "missingAssetCount": len(missing)})
    if not report["ready"]:
        raise PipelineError(f"Build blocked: {len(validation)} schema, {len(readiness)} release and {len(missing)} asset issues; see reports/{version}/missing-assets.json")
    if dry_run:
        return report
    staging = Path(tempfile.mkdtemp(prefix=".build-", dir=store.root))
    try:
        remap = {}
        for asset in dataset["imageAssets"]:
            data = selected[asset["id"]]["bytes"]
            extension = image_info(data)["format"]
            asset_path = f"assets/{digest(data)}.{extension}"
            atomic_write(staging / asset_path, data)
            new_url = f"/data/releases/{version}/{asset_path}"
            remap[asset["url"]] = new_url
            asset["url"] = new_url
        for card in dataset["cards"]:
            for field in ("imageUrl", "backImageUrl"):
                if card.get(field) in remap:
                    card[field] = remap[card[field]]
        for material in dataset["materials"]:
            for field in ("textureUrl", "maskUrl"):
                if material.get(field) in remap:
                    material[field] = remap[material[field]]
        raw = canonical(dataset)
        sha = digest(raw)
        atomic_write(staging / "dataset.json", raw)
        # Inputs are private audit snapshots, not copied into the public tree.
        atomic_write(staging / "snapshots" / "catalog.json", catalog_bytes)
        atomic_write(staging / "snapshots" / "rules.json", rules_bytes)
        source_snapshots = {item["source"]["id"]: item["source"] for item in selected.values()}
        source_snapshots.update({item["sourceId"]: item["sourceSnapshot"] for item in evidence_snapshots})
        atomic_write(staging / "snapshots" / "sources.json", canonical(source_snapshots))
        evidence_snapshot_bytes = canonical(evidence_snapshots)
        atomic_write(staging / "snapshots" / "evidence-claims.json", evidence_snapshot_bytes)
        for item in evidence_snapshots:
            atomic_write(staging / "snapshots" / "evidence" / item["documentSha256"], store.original(item["documentSha256"]))
        metadata = {"schemaVersion": 1, "version": version, "mode": dataset["mode"], "sha256": sha, "createdAt": now(), "catalogSha256": digest(catalog_bytes), "rulesSha256": digest(rules_bytes), "evidenceClaimsSha256": digest(evidence_snapshot_bytes)}
        atomic_write(staging / "release.json", canonical(metadata))
        # os.rename fails if a competing writer already created this version.
        target.parent.mkdir(parents=True, exist_ok=True)
        os.rename(staging, target)
        store.db.execute("INSERT INTO releases(version,dataset_sha256,mode,created_at) VALUES (?,?,?,?)", (version, sha, dataset["mode"], metadata["createdAt"]))
        store.db.commit()
        store.audit("build", {"version": version, "sha256": sha, "mode": dataset["mode"]})
        return metadata
    finally:
        if staging.exists():
            shutil.rmtree(staging)


def checked_release(store, registry, version):
    safe_version(version)
    path = store.root / "releases" / version
    if not path.is_dir():
        raise PipelineError("Requested immutable release does not exist")
    raw = (path / "dataset.json").read_bytes()
    dataset, metadata = json.loads(raw), read_json(path / "release.json")
    row = store.db.execute("SELECT * FROM releases WHERE version=?", (version,)).fetchone()
    if not row or metadata.get("version") != version or dataset.get("version") != version or digest(raw) != metadata.get("sha256") or digest(raw) != row["dataset_sha256"]:
        raise PipelineError("Release metadata or dataset hash failed verification")
    errors = release_readiness(dataset)
    if not errors:
        evidence_errors, _ = evidence_checks(store, registry, dataset)
        errors.extend(evidence_errors)
    missing, selected = ([], {}) if errors else provenance_checks(dataset, store, registry)
    if errors or missing:
        raise PipelineError("Release is not eligible for real publication: " + "; ".join(errors[:3] + [item["reason"] for item in missing[:3]]))
    snapshots = (path / "snapshots" / "evidence-claims.json").read_bytes()
    if digest(snapshots) != metadata.get("evidenceClaimsSha256"):
        raise PipelineError("Immutable evidence claims snapshot hash failed verification")
    for item in json.loads(snapshots):
        if digest((path / "snapshots" / "evidence" / item["documentSha256"]).read_bytes()) != item["documentSha256"]:
            raise PipelineError("Immutable evidence source snapshot hash failed verification")
    for asset in dataset["imageAssets"]:
        expected = f"/data/releases/{version}/assets/"
        if not asset["url"].startswith(expected):
            raise PipelineError("Release asset URL does not belong to this version")
        relative = asset["url"][len(f"/data/releases/{version}/"):]
        local = (path / relative).resolve()
        if not local.is_relative_to(path.resolve()) or digest(local.read_bytes()) != asset["sha256"].lower():
            raise PipelineError("Release asset hash failed verification")
    return path, dataset, metadata


def publish(store, registry, version, dry_run=False, rollback=False):
    path, dataset, metadata = checked_release(store, registry, version)
    public_root = store.root / "public" / "data"
    manifest = {"schemaVersion": 1, "version": version, "mode": "real", "datasetUrl": f"/data/releases/{version}/dataset.json", "sha256": metadata["sha256"], "publishedAt": now()}
    action = "rollback" if rollback else "publish"
    if dry_run:
        store.audit(action + "-dry-run", {"version": version, "sha256": metadata["sha256"]})
        return {**manifest, "dryRun": True}
    # Only complete, hash-checked public trees can become the current version.
    destination = public_root / "releases" / version
    public_root.mkdir(parents=True, exist_ok=True)
    if not destination.exists():
        staging = Path(tempfile.mkdtemp(prefix=".publish-", dir=public_root))
        try:
            shutil.copyfile(path / "dataset.json", staging / "dataset.json")
            if (path / "assets").exists():
                shutil.copytree(path / "assets", staging / "assets")
            destination.parent.mkdir(parents=True, exist_ok=True)
            os.rename(staging, destination)
        finally:
            if staging.exists():
                shutil.rmtree(staging)
    if digest((destination / "dataset.json").read_bytes()) != metadata["sha256"]:
        raise PipelineError("Public release was modified; current manifest was not changed")
    for asset in dataset["imageAssets"]:
        asset_file = destination / "assets" / Path(asset["url"]).name
        if not asset_file.is_file() or digest(asset_file.read_bytes()) != asset["sha256"].lower():
            raise PipelineError("Public release asset was modified; current manifest was not changed")
    atomic_write(public_root / "current.json", canonical(manifest))
    store.audit(action, {"version": version, "sha256": metadata["sha256"]})
    return manifest


def report(store, registry):
    rows = store.latest_records()
    counts = {}
    for row in rows:
        status = row["review_status"] or "ingested"
        counts[status] = counts.get(status, 0) + 1
    current = store.root / "public" / "data" / "current.json"
    result = {"schemaVersion": 1, "generatedAt": now(), "records": len(rows), "reviewCounts": counts,
              "sources": [{"id": source["id"], "enabled": source.get("enabled", False), "permissionStatus": source.get("permissionStatus", "pending")} for source in registry.sources.values()],
              "releases": [dict(row) for row in store.db.execute("SELECT version,dataset_sha256,mode,created_at FROM releases ORDER BY created_at")],
              "current": read_json(current) if current.exists() else None,
              "evidenceClaims": [dict(row) for row in store.db.execute("""SELECT i.id,i.source_id,i.document_sha256,i.claim_sha256,v.status FROM evidence_imports i LEFT JOIN evidence_reviews v ON v.id=(SELECT max(v2.id) FROM evidence_reviews v2 WHERE v2.evidence_import_id=i.id) ORDER BY i.id""")],
              "quarantine": [{"recordId": row["id"], "reason": row["review_detail"]} for row in rows if row["review_status"] == "quarantine"]}
    atomic_write(store.root / "reports" / "latest.json", canonical(result))
    return result
