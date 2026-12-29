"""Quarantined asset preparation; optional processing never changes originals."""
from __future__ import annotations

import json
import io

from . import ai
from .media import image_info
from .security import PipelineError, canonical, digest
from .storage import atomic_write


def prepare_record(store, row, registry, use_opencv=False, require_ocr=False, use_vision=False, generate_kind=None):
    source = registry.get(row["source_id"])
    snapshot = json.loads(row["source_snapshot"])
    if source != snapshot:
        raise PipelineError("Source registry changed after ingest; re-ingest for a new review")
    payload = json.loads(row["payload"])
    if not row["original_sha256"]:
        raise PipelineError("No image original is attached")
    data = store.original(row["original_sha256"])
    info = image_info(data)
    if generate_kind and generate_kind not in ("texture", "mask", "derivedVisual", "restoration"):
        raise PipelineError("Unsupported generation operation; no reference sent")
    edit_mask = store.original(payload["_importedEditableMaskSha256"]) if payload.get("_importedEditableMaskSha256") else None
    if generate_kind == "restoration" and source.get("purpose") != "real":
        raise PipelineError("Restoring a physical card requires a reviewed real-card source")
    if generate_kind in ("derivedVisual", "restoration"):
        from .media import editable_mask
        if edit_mask is None:
            raise PipelineError("derivedVisual requires an explicit imported editableMaskPath; full-card redraw is forbidden")
        editable_mask(edit_mask, (info["width"], info["height"]))
    # This is immutable imported identity, never accepted from generated output.
    expected = {field: payload.get(field) for field in ai.IDENTITY_FIELDS}
    if not all(isinstance(value, str) and value.strip() for value in expected.values()):
        raise PipelineError("Card ID, name, number, language and materialId are required for source identity review")
    result = {"sourceId": source["id"], "sourceUrl": row["source_url"], "sourceIdentity": expected,
              "sha256": row["original_sha256"], "image": info, "rightsCleared": source["rightsCleared"],
              "usageBasis": source["usageBasis"], "aiReviewed": False, "processing": []}
    if use_opencv:
        try:
            import cv2
            import numpy as np
        except ImportError as exc:
            raise PipelineError("OpenCV preprocessing requested but optional dependencies are missing") from exc
        decoded = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
        if decoded is None:
            raise PipelineError("OpenCV could not decode source image")
        gray = cv2.cvtColor(decoded, cv2.COLOR_BGR2GRAY)
        # Produce an OCR aid, not a replacement real scan or an invented crop.
        processed = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 9)
        ok, encoded = cv2.imencode(".png", processed)
        if not ok:
            raise PipelineError("OpenCV could not encode preprocessing result")
        processed_bytes = encoded.tobytes()
        processed_hash = digest(processed_bytes)
        atomic_write(store.root / "prepared" / f"{processed_hash}.png", processed_bytes)
        result["processing"].append({"operation": "ocr-aid", "sha256": processed_hash, "derivedFromSha256": row["original_sha256"]})
    if require_ocr:
        try:
            import pytesseract
            from PIL import Image
            import io
            recognized = pytesseract.image_to_string(Image.open(io.BytesIO(data)), timeout=20)
        except Exception as exc:
            raise PipelineError("OCR requested but engine, language data, dependency, or decoding is unavailable") from exc
        normalized = " ".join(recognized.split()).casefold()
        if not all(str(expected[field]).casefold() in normalized for field in ("name", "number")):
            raise PipelineError("OCR could not confirm imported card name and number")
        # Do not persist arbitrary source text or provider responses into public output.
        result["processing"].append({"operation": "ocr", "identityMatched": True})
    if use_vision or generate_kind:
        if source.get("allowAiProcessing") is not True:
            raise PipelineError("Source grant does not explicitly permit external AI processing")
        if generate_kind and source.get("usageBasis") != "original" and source.get("allowDerivatives") is not True:
            raise PipelineError("Source grant does not explicitly permit derived image generation")
        back_sha = payload.get("_importedBackSha256")
        result["analysis"] = ai.analyze(store, data, expected, back_bytes=store.original(back_sha) if back_sha else None)
        result["aiReviewed"] = True
    if generate_kind:
        generated, generated_metadata = ai.generate(store, data, expected, generate_kind, edit_mask=edit_mask)
        generated_info = image_info(generated)
        generated_hash = digest(generated)
        target = store.root / "prepared" / f"{generated_hash}.{generated_info['format']}"
        if target.exists() and digest(target.read_bytes()) != generated_hash:
            raise PipelineError("Prepared derived image failed hash verification")
        atomic_write(target, generated)
        result["derived"] = {**generated_metadata, "sha256": generated_hash, "file": target.name}
    return result


def prepare(store, registry, limit=100, **options):
    output = {"prepared": 0, "approved": 0, "quarantine": 0, "records": []}
    skip = ("approved", "rejected") if options.get("use_vision") or options.get("generate_kind") else ("approved", "rejected", "prepared")
    pending = [row for row in store.latest_records() if row["review_status"] not in skip][:limit]
    for row in pending:
        try:
            prepared = prepare_record(store, row, registry, **options)
            repair = prepared.get("derived", {}).get("layer") == "derivedVisual"
            status = "approved" if prepared.get("aiReviewed") is True and not repair else "prepared"
            detail = ("Human review required for repaired candidate, edition, mask and protected details"
                      if repair else "Independent vision identity review approved against permitted immutable source"
                      if status == "approved" else "Awaiting independent vision review or optional human source identity review")
            store.review(row["id"], status, detail, prepared)
        except PipelineError as exc:
            store.review(row["id"], "quarantine", str(exc))
            status = "quarantine"
        output[status] += 1
        output["records"].append({"id": row["id"], "status": status})
    store.audit("prepare", {"counts": {key: output[key] for key in ("prepared", "approved", "quarantine")}})
    return output
