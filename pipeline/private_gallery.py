"""Import independently reviewed sides of a physical NBA card for the local gallery."""
from __future__ import annotations

from contextlib import closing, suppress
import json
from pathlib import Path, PureWindowsPath
import re
import sqlite3
import tempfile
from urllib.parse import urlsplit

from .gallery import PREVIEW_KEYS, PRODUCT, ROOT, SIDES, edition_index, side_fields, thumbnail, validate_edition
from .media import image_info, verify_protected_pixels
from .security import PipelineError, digest, read_json
from .storage import atomic_write

CATALOG = "src/lib/data/nba-local-art.json"
MEDIA = "/previews/nba-local/"
HASH = re.compile(r"[a-f0-9]{64}")
MAX_IMAGE = 20_000_000


def _text(row, key):
    value = row.get(key)
    if not isinstance(value, str) or not value.strip() or len(value) > 2000:
        raise PipelineError(f"Missing or invalid {key}")
    return value.strip()


def _source(row, key="source"):
    source = _text(row, key)
    parsed = urlsplit(source)
    if parsed.scheme and (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password):
        raise PipelineError("Use a credential-free HTTPS source or a descriptive physical collection reference")
    if PureWindowsPath(source).is_absolute() or source.startswith("/") or any(ord(c) < 32 for c in source):
        raise PipelineError("Source provenance must not be a private file path or contain control characters")
    return source


def _local_file(directory, value):
    name = Path(value)
    if name.is_absolute() or PureWindowsPath(value).drive:
        raise PipelineError("Scan path must be relative to the manifest directory")
    path = (directory / name).resolve()
    if not path.is_relative_to(directory) or not path.is_file():
        raise PipelineError("Scan file must exist inside the manifest directory")
    if path.stat().st_size > MAX_IMAGE:
        raise PipelineError("A scan exceeds 20 MB")
    return path


def _known_images(root):
    """Detect reusing any already evidenced image for a different card identity."""
    known = {}

    def remember(sha, identity):
        if sha in known and known[sha] != identity:
            raise PipelineError("Existing image evidence assigns the same bytes to different cards")
        known[sha] = identity

    promo = root / "static/previews/topps-2025-26/manifest.json"
    if promo.exists():
        for card in read_json(promo)["cards"]:
            remember(card["sha256"], PREVIEW_KEYS[card["id"]] + ":" + card["number"] + "/front")
    for path in ("static/previews/topps-hobby-sheets/manifest.json", "src/lib/data/nba-public-art.json"):
        manifest = root / path
        if manifest.exists():
            for card in read_json(manifest)["cards"]:
                for side in SIDES:
                    _, _, original, small, _, _ = side_fields(side)
                    for field in (original, small):
                        if card.get(field):
                            remember(card[field], card["id"] + "/" + side)
    return known


def _media_ref(data):
    return MEDIA + digest(data) + "." + image_info(data)["format"]


def _prepare_row(row, directory, index):
    if not isinstance(row, dict) or row.get("side") not in SIDES:
        raise PipelineError("Expected a reviewed front or back")
    side = row["side"]
    variant, number = _text(row, "variantId"), _text(row, "number")
    label = validate_edition(index, row)
    source, note = _source(row), _text(row, "reviewNote")
    scan = _local_file(directory, _text(row, "file")).read_bytes()
    scan_hash = digest(scan)
    if "sha256" in row and row["sha256"] != scan_hash:
        raise PipelineError(f"Card #{number}: supplied SHA-256 differs from the scan")
    raw = _local_file(directory, _text(row, "originalFile")).read_bytes() if "originalFile" in row else scan
    if "originalSha256" in row and row["originalSha256"] != digest(raw):
        raise PipelineError(f"Card #{number}: raw original failed hash verification")
    original_url, scan_url = _media_ref(raw), _media_ref(scan)
    media = {original_url: raw, scan_url: scan}
    treatment = row.get("treatment", "original")
    display = scan
    art = {"source": source, "originalUrl": original_url, "originalSha256": digest(raw),
           "scanUrl": scan_url, "scanSha256": scan_hash, "treatment": treatment, "publicDisplay": False,
           "reviewNote": note}
    if source.startswith("https://"):
        art["sourceUrl"] = source
    if "originalImageUrl" in row:
        original_source = _source(row, "originalImageUrl")
        if not original_source.startswith("https://"):
            raise PipelineError("An original image URL must be HTTPS")
        art["originalImageUrl"] = original_source
    if treatment == "ai-restored":
        display = _local_file(directory, _text(row, "restoredFile")).read_bytes()
        mask = _local_file(directory, _text(row, "editableMaskFile")).read_bytes()
        verify_protected_pixels(scan, display, mask)
        art["maskUrl"] = _media_ref(mask)
        art["maskSha256"] = digest(mask)
        media[art["maskUrl"]] = mask
    elif treatment != "original" or "restoredFile" in row or "editableMaskFile" in row:
        raise PipelineError("Expected original or a reviewed masked ai-restored scan")
    thumb, width, height = thumbnail(display)
    url, thumb_url = _media_ref(display), MEDIA + digest(thumb) + ".webp"
    media.update({url: display, thumb_url: thumb})
    picture, small, checksum, small_checksum, w, h = side_fields(side)
    material = "prism" if "superfractor" in variant or "prism" in variant else (
        "refractor" if "fractor" in variant or "speckle" in variant else "chrome")
    card = {"id": variant + ":" + number, "number": number, "name": row["name"], "team": row.get("team", ""),
            "subtitle": label, "material": material, "privateOnly": True,
            picture: url, small: thumb_url, checksum: digest(display), small_checksum: digest(thumb),
            w: width, h: height, side + "Art": art}
    if side == "front":
        card.update(source=source, reviewNote=note)
        if "sourceUrl" in art:
            card["sourceUrl"] = art["sourceUrl"]
    return card, media


def _stored_asset(root, url, sha):
    if not isinstance(sha, str) or not HASH.fullmatch(sha) or url not in [
            MEDIA + sha + "." + ext for ext in ("jpeg", "png", "webp")]:
        raise PipelineError("Invalid local gallery asset reference")
    asset = root / "static" / url[1:]
    if not asset.is_file() or digest(asset.read_bytes()) != sha:
        raise PipelineError("Existing local artwork failed hash verification")


def _remember(known, sha, identity):
    if known.get(sha, identity) != identity:
        raise PipelineError(f"{identity}: identical image assigned to another card or side")
    known[sha] = identity


def _existing(root, index, known):
    path = root / CATALOG
    cards = read_json(path)["cards"] if path.exists() else []
    by_id = {}
    for card in cards:
        card_id = card["id"]
        variant, separator, number = card_id.partition(":")
        if not separator or number != card["number"] or card_id in by_id or card.get("privateOnly") is not True:
            raise PipelineError("Existing local gallery contains a conflicting identity")
        validate_edition(index, {**card, "variantId": variant})
        for side in SIDES:
            picture, small, checksum, small_checksum, _, _ = side_fields(side)
            if picture not in card:
                continue
            refs = [(card[picture], card[checksum]), (card[small], card[small_checksum])]
            art = card.get(side + "Art")
            if art:
                _source(art)
                _text(art, "reviewNote")
                if art.get("publicDisplay") is not False:
                    raise PipelineError("Local art cannot grant public display")
                refs.extend([(art["originalUrl"], art["originalSha256"]), (art["scanUrl"], art["scanSha256"])])
                if art["treatment"] == "ai-restored":
                    refs.append((art["maskUrl"], art["maskSha256"]))
            else:
                _source(card)
                _text(card, "reviewNote")
            for url, sha in set(refs):
                _stored_asset(root, url, sha)
                # A single source photograph can show both sides or multiple physical cards.
                if url in (card[picture], card[small]) or art and url == art["scanUrl"]:
                    _remember(known, sha, card_id + "/" + side)
        by_id[card_id] = card
    return by_id


def _import_locked(manifest, root, dry_run, stage):
    bundle = read_json(manifest)
    if (not isinstance(bundle, dict) or bundle.get("schemaVersion") != 1 or bundle.get("productId") != PRODUCT
            or not isinstance(bundle.get("cards"), list) or not bundle["cards"]):
        raise PipelineError("Expected a schemaVersion 1 Chrome 2025–26 Hobby manifest with reviewed scans")
    index = edition_index(root)
    known = _known_images(root)
    existing = _existing(root, index, known)
    imported = skipped = 0
    for row in bundle["cards"]:
        card, media = _prepare_row(row, manifest.parent, index)
        card_id, side = card["id"], row["side"]
        picture, small, checksum, _, _, _ = side_fields(side)
        prev = existing.get(card_id, {})
        art = card[side + "Art"]
        prev_art = prev.get(side + "Art", {})
        if picture in prev:
            prev_original = prev_art.get("originalSha256", prev[checksum])
            same_scan = prev_art.get("scanSha256", prev[checksum]) == art["scanSha256"]
            if (prev[checksum] == card[checksum] and prev_art == art) or (
                    prev_art.get("treatment") == "ai-restored" and art["treatment"] == "original"
                    and same_scan and prev_original == art["originalSha256"] and not row.get("replacesSha256")):
                skipped += 1
                continue
            if not same_scan or (prev_art and prev_original != art["originalSha256"]) or (
                    prev_art.get("treatment") == "ai-restored" and prev[checksum] != card[checksum]):
                if row.get("replacesSha256") != prev[checksum]:
                    raise PipelineError(f"{card_id}: conflicting {side} image; identify the replaced image by hash")
        for url, data in media.items():
            if url in (card[picture], card[small], art["scanUrl"]):
                _remember(known, digest(data), card_id + "/" + side)
            (stage / Path(url).name).write_bytes(data)
        if side == "front" and "sourceUrl" not in card:
            prev.pop("sourceUrl", None)
        existing[card_id] = {**prev, **card}
        imported += 1

    if imported and not dry_run:
        destination = root / "static" / MEDIA.strip("/")
        destination.mkdir(parents=True, exist_ok=True)
        installed = []
        try:
            for ready in stage.iterdir():
                target = destination / ready.name
                if target.exists():
                    if digest(target.read_bytes()) != ready.stem:
                        raise PipelineError("A content-addressed gallery file has unexpected bytes")
                    continue
                atomic_write(target, ready.read_bytes())
                installed.append(target)
            cards = sorted(existing.values(), key=lambda item: (
                not item["id"].startswith("base:"), int(item["number"]) if item["number"].isdigit() else 0, item["id"]))
            atomic_write(root / CATALOG, (json.dumps({"cards": cards}, ensure_ascii=False, indent=2) + "\n").encode())
        except BaseException:
            for path in installed:
                with suppress(FileNotFoundError):
                    path.unlink()
            raise
    return {"imported": imported, "skipped": skipped,
            "localBaseFronts": sum(c["id"].startswith("base:") and "frontUrl" in c for c in existing.values()),
            "localBaseBacks": sum(c["id"].startswith("base:") and "backUrl" in c for c in existing.values()), "dryRun": dry_run}

def import_private_gallery(source, root=ROOT, dry_run=False):
    manifest = Path(source).resolve()
    if manifest.is_dir():
        manifest = manifest / "cards.json"
    if not manifest.is_file() or manifest.stat().st_size > 4_000_000:
        raise PipelineError("Expected a local manifest file, or a directory containing cards.json")
    root = Path(root).resolve()
    # A SQLite writer lock also releases automatically if the importer is interrupted.
    state = root / "var/cardlab/private-gallery"
    state.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(state / "imports.sqlite3", timeout=30)) as lock:
        try:
            lock.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError as exc:
            raise PipelineError("Local gallery is busy; retry after the other import finishes") from exc
        with tempfile.TemporaryDirectory(dir=state) as temporary:
            return _import_locked(manifest, root, dry_run, Path(temporary))
