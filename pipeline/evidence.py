"""Bind rule assertions to permitted immutable source documents and explicit review.

An inline reviewStatus, an AI self-report, or an arbitrary URL is never approval.
One-time source mappings can pin exact claims for unattended recurring builds.
"""
from __future__ import annotations

import json
from pathlib import Path

from .security import PipelineError, canonical, digest, fetch_bytes, local_bundle_path, permitted_provenance_url, read_json
from .storage import now


def claim_for(dataset, evidence, document_sha):
    return {"schemaVersion": 1, "productId": dataset["product"]["id"],
            "packaging": dataset["product"]["packaging"],
            "rules": dataset["rules"], "evidence": evidence, "documentSha256": document_sha}


def permitted_evidence_source(registry, source_id):
    source = registry.get(source_id)
    if source.get("purpose") not in ("real", "real-evidence") or source.get("usageBasis") not in ("permission", "license"):
        raise PipelineError("Real evidence requires a permitted real source and recorded usage grant")
    return source


def ingest_evidence(store, registry, input_path: Path, source_id):
    source = permitted_evidence_source(registry, source_id)
    registry.local(source_id)
    document = read_json(input_path)
    if not isinstance(document, dict) or not isinstance(document.get("productId"), str) or not isinstance(document.get("packaging"), str) or not isinstance(document.get("rules"), dict) or not isinstance(document.get("evidence"), list) or not document["evidence"]:
        raise PipelineError("Evidence bundle requires productId, packaging, full rules and evidence entries")
    dataset = {"product": {"id": document["productId"], "packaging": document["packaging"]}, "rules": document["rules"]}
    snapshot = canonical(source).decode()
    results = []
    for entry in document["evidence"]:
        if not isinstance(entry, dict) or not isinstance(entry.get("evidence"), dict):
            raise PipelineError("Evidence bundle entries require an evidence object and sourcePath/sourceDocumentUrl")
        evidence = entry["evidence"]
        source_url = evidence.get("url") or entry.get("sourceUrl")
        if not isinstance(source_url, str) or not permitted_provenance_url(source_url, source):
            raise PipelineError("Evidence URL is outside the explicitly permitted source grant")
        if evidence.get("productId") != document["productId"] or evidence.get("packaging") != document["packaging"]:
            raise PipelineError("Evidence product and packaging must match the complete rules mapping")
        if entry.get("sourcePath"):
            path = local_bundle_path(input_path.resolve().parent, entry["sourcePath"], source)
            if path.stat().st_size > 20_000_000:
                raise PipelineError("Evidence document exceeds size limit")
            raw = path.read_bytes()
        elif entry.get("sourceDocumentUrl"):
            document_url = entry["sourceDocumentUrl"]
            if not isinstance(document_url, str) or not permitted_provenance_url(document_url, source):
                raise PipelineError("Evidence document URL is outside the source grant")
            raw = fetch_bytes(document_url, source)
        else:
            raise PipelineError("Evidence requires immutable source document bytes; URL text alone is insufficient")
        if not raw:
            raise PipelineError("Evidence source document is empty")
        document_sha = store.blob(raw)
        claim = claim_for(dataset, evidence, document_sha)
        claim_sha = digest(canonical(claim))
        existing = store.db.execute("SELECT id FROM evidence_imports WHERE source_id=? AND source_snapshot=? AND claim_sha256=?", (source_id, snapshot, claim_sha)).fetchone()
        if existing:
            evidence_id = existing["id"]
        else:
            cursor = store.db.execute("INSERT INTO evidence_imports(source_id,source_snapshot,document_sha256,source_url,claim_sha256,claim_json,created_at) VALUES (?,?,?,?,?,?,?)", (source_id, snapshot, document_sha, source_url, claim_sha, canonical(claim).decode(), now()))
            evidence_id = cursor.lastrowid
        pinned = source.get("approvedEvidenceClaims", [])
        if not isinstance(pinned, list) or not all(isinstance(value, str) for value in pinned):
            raise PipelineError("approvedEvidenceClaims must be a list of exact SHA-256 claim hashes")
        latest = store.db.execute("SELECT status FROM evidence_reviews WHERE evidence_import_id=? ORDER BY id DESC LIMIT 1", (evidence_id,)).fetchone()
        if claim_sha in pinned and (not latest or latest["status"] != "rejected"):
            store.db.execute("INSERT INTO evidence_reviews(evidence_import_id,status,reviewer,detail,created_at) VALUES (?,?,?,?,?)", (evidence_id, "approved", "pinned-source-mapping", "Exact source document, evidence and full rule parameter hash matched the approved registry mapping", now()))
        store.db.commit()
        latest = store.db.execute("SELECT status FROM evidence_reviews WHERE evidence_import_id=? ORDER BY id DESC LIMIT 1", (evidence_id,)).fetchone()
        results.append({"id": evidence_id, "evidenceId": evidence.get("id"), "documentSha256": document_sha, "claimSha256": claim_sha, "status": latest["status"] if latest else "awaiting-source-mapping-review"})
    store.audit("ingest-evidence", {"sourceId": source_id, "claims": len(results), "approvedMappings": sum(item["status"] == "approved" for item in results)})
    return {"claims": results}


def review_evidence(store, registry, evidence_id, approve, note):
    if not isinstance(note, str) or len(note.strip()) < 12:
        raise PipelineError("Evidence mapping review needs a meaningful note of at least 12 characters")
    row = store.db.execute("SELECT * FROM evidence_imports WHERE id=?", (evidence_id,)).fetchone()
    if not row:
        raise PipelineError("Evidence import does not exist")
    if approve:
        source = permitted_evidence_source(registry, row["source_id"])
        if source != json.loads(row["source_snapshot"]) or not permitted_provenance_url(row["source_url"], source):
            raise PipelineError("Evidence source grant changed or source URL is not permitted")
        store.original(row["document_sha256"])
    store.db.execute("INSERT INTO evidence_reviews(evidence_import_id,status,reviewer,detail,created_at) VALUES (?,?,?,?,?)", (evidence_id, "approved" if approve else "rejected", "human-source-mapping-review", note.strip(), now()))
    store.db.commit()
    store.audit("review-evidence", {"evidenceImportId": evidence_id, "approved": bool(approve)})
    return {"id": evidence_id, "status": "approved" if approve else "rejected", "claimSha256": row["claim_sha256"]}


def evidence_checks(store, registry, dataset):
    errors, matched = [], []
    rows = store.db.execute("""SELECT i.*,v.status FROM evidence_imports i LEFT JOIN evidence_reviews v
      ON v.id=(SELECT max(v2.id) FROM evidence_reviews v2 WHERE v2.evidence_import_id=i.id)
      ORDER BY i.id DESC""").fetchall()
    for evidence in dataset["evidence"]:
        found = None
        for row in rows:
            if row["status"] != "approved":
                continue
            claim = claim_for(dataset, evidence, row["document_sha256"])
            if digest(canonical(claim)) != row["claim_sha256"] or canonical(claim).decode() != row["claim_json"]:
                continue
            try:
                source = permitted_evidence_source(registry, row["source_id"])
                if source != json.loads(row["source_snapshot"]) or not permitted_provenance_url(row["source_url"], source):
                    continue
                store.original(row["document_sha256"])
            except PipelineError:
                continue
            found = {"evidenceId": evidence["id"], "sourceId": row["source_id"], "sourceSnapshot": source, "documentSha256": row["document_sha256"], "claimSha256": row["claim_sha256"], "claim": claim, "approval": "registered-exact-mapping"}
            break
        if found:
            matched.append(found)
        else:
            errors.append(f"Evidence {evidence['id']} has no approved immutable source mapping for this exact product, packaging and full rules")
    return errors, matched
