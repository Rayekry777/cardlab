"""Audit the active NBA gallery per printed side, independently of ownership and rights."""
from __future__ import annotations

import hashlib
import json
from collections import Counter
from pathlib import Path

from PIL import Image

from .gallery import CHECKLIST, LOCAL, PRODUCT, PUBLIC, ROOT, SIDES, read, side_fields
from .security import PipelineError
from .storage import atomic_write

RESEARCH = Path("var/research/topps-2025-26")
TARGET_SHORT_EDGE = 750


def _image(root, url, checksum=None):
    static = (root / "static").resolve()
    path = (static / url.lstrip("/")).resolve()
    if not path.is_relative_to(static):
        raise PipelineError("Artwork URL is outside the static gallery")
    with path.open("rb") as stream:
        sha = hashlib.file_digest(stream, "sha256").hexdigest()
    if checksum and checksum != sha:
        raise PipelineError(f"Artwork checksum mismatch: {url}")
    with Image.open(path) as image:
        width, height = image.size
        if image.getexif().get(274) in (5, 6, 7, 8):
            width, height = height, width
    return {"url": url, "sha256": sha, "width": width, "height": height}


def _capture(evidence, promo):
    if promo:
        return "publisher-artwork", "Embedded card art in the Topps sales sheet."
    folder = evidence.get("file", "").split("/")[0]
    if folder.startswith(("dufrene-", "stand-")):
        return "photograph", "Physical card photographed on a table or stand in this seller batch."
    if folder.startswith("hobby") and "photograph" in evidence.get("reviewNote", "").lower():
        return "photograph", "Collector photograph documented in the matching side's identity review."
    return "unknown", None


def _side(root, key, side, edition, tier, evidence, reviews):
    picture, _, checksum, _, w, h = side_fields(side)
    art = edition.get(side + "Art", {})
    image = _image(root, edition[picture], edition.get(checksum))
    if (image["width"], image["height"]) != (edition[w], edition[h]):
        raise PipelineError(f"{key}/{side}: recorded dimensions differ from gallery asset")
    original = image
    if art.get("originalUrl") and art["originalUrl"] != image["url"]:
        original = _image(root, art["originalUrl"], art.get("originalSha256"))
    detail = reviews.get((key, side, image["sha256"]), {})
    if tier != "local" or evidence.get("sha256") != art.get("scanSha256", image["sha256"]):
        evidence = {}
    method, basis = _capture(evidence, tier == "promo")
    method = detail.get("captureMethod", method)
    basis = detail.get("methodEvidence", basis)
    if method == "documented-scan" and not basis:
        raise PipelineError(f"{key}/{side}: scan requires evidence of the acquisition method")
    visual = detail.get("visualReview", "pending")
    short_edge = min(image["width"], image["height"])
    issues = list(detail.get("issues", []))
    if short_edge < TARGET_SHORT_EDGE:
        issues.append("short-edge-below-target")
    glare = detail.get("glare", "unreviewed")
    watermark = detail.get("watermark", "unreviewed")
    if visual in ("rejected", "reviewed-defects") or glare == "interfering" or watermark == "present" or issues:
        quality = "upgrade-needed"
    elif visual == "passed" and glare == "none-interfering" and watermark == "none-observed":
        quality = "inspect-ready"
    elif visual == "screened":
        quality = "screened-detail-pending"
    else:
        quality = "visual-review-pending"
    source = art.get("sourceUrl") or art.get("source") or edition.get("sourceUrl")
    permission = art.get("permissionReference") or edition.get(
        "backPermissionReference" if side == "back" else "permissionReference")
    if tier == "public" and not (permission and source and art.get("publicDisplay", True)):
        raise PipelineError(f"{key}/{side}: public side lacks provenance or a permission reference")
    return {
        "quality": quality, "captureMethod": method, "methodEvidence": basis,
        "visualReview": visual, "glare": glare, "watermark": watermark,
        "issues": issues, "visualNote": detail.get("note"), "reviewBasis": detail.get("reviewBasis"),
        "shortEdge": short_edge, "meetsSizeTarget": short_edge >= TARGET_SHORT_EDGE,
        "display": image, "original": original, "sourcePage": source,
        "originalImageUrl": art.get("originalImageUrl") or evidence.get("originalImageUrl"),
        "treatment": art.get("treatment", "original"), "publicDisplay": tier == "public",
        "permissionReference": permission if tier == "public" else None,
    }


def audit_art_quality(root=ROOT):
    manifests = []
    for tier, path in (("promo", "src/lib/data/nba-private-art.json"), ("local", LOCAL), ("public", PUBLIC)):
        if tier == "local" and not (root / path).exists():
            continue
        manifests.append((tier, {c["id"]: c for c in read(root / path)["cards"]}))
    evidence_file = root / RESEARCH / "verified-nba-sides.json"
    evidence_rows = read(evidence_file)["cards"] if evidence_file.exists() else []
    evidence = {(c["variantId"] + ":" + c["number"], c["side"]): c for c in evidence_rows}
    review_file = root / RESEARCH / "quality-candidates/reviews.json"
    reviewed = read(review_file) if review_file.exists() else {"activeReviews": [], "candidates": []}
    reviews = {(row["id"], row["side"], row["sha256"]): row for row in reviewed["activeReviews"]}
    candidates = {}
    for item in reviewed["candidates"]:
        candidates.setdefault((item["id"], item["side"]), []).append(item)
    editions = {"base:" + c["number"]: c for c in read(root / CHECKLIST)["cards"]}
    for _, cards in manifests:
        editions.update(cards)
    rows = []
    counts = {"base": {"front": Counter(), "back": Counter()},
              "special": {"front": Counter(), "back": Counter()}}
    for key in sorted(editions, key=lambda k: (not k.startswith("base:"), int(k[5:]) if k.startswith("base:") else 0, k)):
        card = editions[key]
        for side in SIDES:
            row = {"id": key, "number": card["number"], "name": card["name"], "side": side}
            for tier, catalog in reversed(manifests):
                edition = catalog.get(key, {})
                if edition.get(side + "Url"):
                    row.update(_side(root, key, side, edition, tier, evidence.get((key, side), {}), reviews))
                    break
            else:
                row.update(quality="missing", captureMethod=None, display=None, original=None,
                           sourcePage=None, publicDisplay=False, permissionReference=None)
            row["candidates"] = [{k: v for k, v in item.items() if k not in ("id", "side")}
                                 for item in candidates.get((key, side), [])]
            rows.append(row)
            totals = counts["base" if key.startswith("base:") else "special"][side]
            totals[row["quality"]] += 1
            for metric, flag in (("present", row["display"]), ("public", row["publicDisplay"]),
                                 ("visuallyScreened", row.get("visualReview") not in (None, "pending")),
                                 ("screenedDetailPending", row.get("visualReview") == "screened"),
                                 ("visuallyPassed", row.get("visualReview") == "passed"),
                                 ("visuallyFlagged", row.get("visualReview") in ("reviewed-defects", "rejected")),
                                 ("confirmedScan", row["captureMethod"] == "documented-scan"),
                                 ("inspectReadyScan", row["captureMethod"] == "documented-scan"
                                  and row["quality"] == "inspect-ready" and row["glare"] == "none-interfering"
                                  and row["watermark"] == "none-observed"),
                                 ("noInterferingGlareReviewed", row.get("glare") == "none-interfering"),
                                 ("below400", row.get("shortEdge", 400) < 400),
                                 ("meetsSizeTarget", row.get("meetsSizeTarget")),
                                 ("aiRestored", row.get("treatment") == "ai-restored")):
                totals[metric] += int(bool(flag))
    result = {"productId": PRODUCT, "targetShortEdge": TARGET_SHORT_EDGE, "counts": counts, "sides": rows}
    atomic_write(root / "docs/nba-art-quality.json",
                 (json.dumps(result, ensure_ascii=False, indent=2) + "\n").encode())
    base = counts["base"]
    summary = {}
    for side in SIDES:
        suffix = side.capitalize()
        summary["base" + suffix + "Scans"] = base[side]["inspectReadyScan"]
        summary["base" + suffix + "AtTarget"] = base[side]["meetsSizeTarget"]
        summary["base" + suffix + "s"] = base[side]["present"]
        summary["baseAI" + suffix + "s"] = base[side]["aiRestored"]
        summary["publicBase" + suffix + "s"] = base[side]["public"]
    atomic_write(root / "src/lib/data/nba-local-quality.json",
                 (json.dumps(summary, indent=2) + "\n").encode())
    return counts
