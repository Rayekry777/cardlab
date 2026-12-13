"""Prepare the NBA room's real card faces from reviewed originals."""
from __future__ import annotations

import csv
import io
import json
from pathlib import Path

from PIL import Image, ImageOps

from .core import asset_records
from .media import image_info
from .security import PipelineError, digest, permitted_provenance_url
from .storage import atomic_write

ROOT = Path(__file__).resolve().parents[1]
PRODUCT = "topps-chrome-basketball-2025-26-hobby"
CHECKLIST = "static/data/candidates/topps-chrome-basketball-2025-26-base-checklist.json"
PREVIEWS = "static/previews/topps-2025-26"
HOBBY_PREVIEWS = "static/previews/topps-hobby-sheets"
LOCAL = "src/lib/data/nba-local-art.json"
PUBLIC = "src/lib/data/nba-public-art.json"
RELEASE = "src/lib/hobby/data/v1.json"
SIDES = ("front", "back")


def side_fields(side):
    if side == "front":
        return "frontUrl", "thumbnailUrl", "sha256", "thumbnailSha256", "width", "height"
    return "backUrl", "backThumbnailUrl", "backSha256", "backThumbnailSha256", "backWidth", "backHeight"


def edition_index(root):
    base = {card["number"]: card for card in read(root / CHECKLIST)["cards"]}
    path = root / RELEASE
    release = read(path) if path.exists() else {"events": [], "groups": {}}
    events = {event["id"]: event for event in release["events"]}
    return base, events, release["groups"]


def validate_edition(index, card):
    base, events, groups = index
    variant, number = card["variantId"], card["number"]
    event = events.get(variant, {})
    if variant == "base":
        identity = base.get(number)
    else:
        row = groups.get(event.get("group"), {}).get(number)
        identity = {"name": row[0], "team": row[1] or ""} if row else None
    if not identity or (identity["name"], identity["team"]) != (card.get("name"), card.get("team", "")):
        raise PipelineError(f"Card {variant} #{number}: identity differs from the official checklist")
    return event.get("label", "Base")

# Keys identify the exact pictured edition. Two promo captions omitted the parallel.
PREVIEW_KEYS = {
    "anthony-edwards-base": "base",
    "nikola-jokic-frozenfractor": "base-frozenfractor",
    "cooper-flagg-skylight": "base-skylight",
    "lamelo-ball-serenity": "serenity",
    "ace-bailey-go-time": "go-time",
    "cade-cunningham-ball-of-duty-blue": "ball-of-duty-refractor-blue",
    "allen-iverson-chrome-auto-refractor": "topps-chrome-autographs-refractor",
    "vj-edgecombe-helix-superfractor": "helix-superfractor",
    "ace-bailey-chrome-auto-superfractor": "topps-chrome-autographs-rookies-superfractor",
    "cooper-flagg-future-stars-auto": "promo-future-stars-unidentified-parallel",
    "carmelo-anthony-stratospheric-auto": "promo-stratospheric-unidentified-parallel",
}


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def manifest(path, cards):
    atomic_write(path, (json.dumps({"cards": cards}, indent=2, ensure_ascii=False) + "\n").encode())


def thumbnail(original):
    with Image.open(io.BytesIO(original)) as image:
        image = ImageOps.exif_transpose(image)
        width, height = image.size
        image.thumbnail((240, 300), Image.Resampling.LANCZOS)
        result = io.BytesIO()
        image.convert("RGB").save(result, "WEBP", quality=82, method=6)
    return result.getvalue(), width, height


def private_art(root):
    items = []
    for card in read(root / PREVIEWS / "manifest.json")["cards"]:
        path = root / "static" / card["imageUrl"].lstrip("/")
        data = path.read_bytes()
        if digest(data) != card["sha256"]:
            raise PipelineError("Preview original hash mismatch")
        thumb, width, height = thumbnail(data)
        url = card["imageUrl"].rsplit("/", 1)[0] + "/thumbs/" + card["id"] + ".webp"
        atomic_write(root / "static" / url.lstrip("/"), thumb)
        variant = PREVIEW_KEYS[card["id"]]
        items.append({
            "id": variant + ":" + card["number"], "number": card["number"], "name": card["name"],
            "team": card["team"], "subtitle": card["subset"] + (
                " · " + card["variant"] if card["variant"] and card["variant"] != card["subset"]
                else " · 具体平行版未注明" if not card["variant"] else ""),
            "material": "prism" if "superfractor" in variant else "chrome" if variant == "base" else "refractor",
            "frontUrl": card["imageUrl"], "thumbnailUrl": url, "width": width, "height": height,
            "sourceUrl": card["imageAsset"]["sourceUrl"] + "#page=" + str(card["imageAsset"]["pdfPage"]),
        })
    sheet = root / HOBBY_PREVIEWS / "manifest.json"
    if sheet.exists():
        for card in read(sheet)["cards"]:
            for field, checksum in (("frontUrl", "sha256"), ("thumbnailUrl", "thumbnailSha256")):
                path = root / "static" / card[field].lstrip("/")
                if digest(path.read_bytes()) != card[checksum]:
                    raise PipelineError(f"Hobby preview hash mismatch for {card['id']}")
            fields = ("id", "number", "name", "team", "subtitle", "material", "frontUrl", "thumbnailUrl", "width", "height")
            items.append({**{k: card[k] for k in fields}, "sourceUrl": card["sourceUrl"] + "#page=" + str(card["sourcePage"])})
    if len({card["id"] for card in items}) != len(items):
        raise PipelineError("Duplicate edition in promotional artwork")
    manifest(root / "src/lib/data/nba-private-art.json", items)


def export_gallery(store, registry, root=ROOT):
    index = edition_index(root)
    variants = {}
    files = {}
    owners = {}
    for options in asset_records(store, registry).values():
        for item in options:
            row, source = item["row"], item["source"]
            card = json.loads(row["payload"])
            side = card.get("side")
            if item["derived"] or card.get("productId") != PRODUCT or side not in SIDES:
                continue
            if not (source.get("purpose") == "real" and source.get("usageBasis") in ("permission", "license")
                    and source.get("publicWebDisplay") is True and source.get("permissionReference")
                    and permitted_provenance_url(row["source_url"], source)):
                continue
            key = card["cardId"]
            if not card.get("variantId") or key != card["variantId"] + ":" + card["number"]:
                raise PipelineError("Card ID does not match its edition and number")
            validate_edition(index, card)
            identity = (key, side)
            if owners.setdefault(item["sha256"], identity) != identity:
                raise PipelineError("An approved image is assigned to different cards or sides")
            if card.get("materialId") not in ("chrome", "refractor", "prism"):
                raise PipelineError("Gallery artwork requires a reviewed chrome, refractor or prism material")
            picture, small, checksum, small_checksum, width_key, height_key = side_fields(side)
            entry = variants.setdefault(key, {
                "id": key, "number": card["number"], "name": card["name"], "team": card.get("team", ""),
                "subtitle": card.get("variantLabel") or card["variantId"], "material": card["materialId"],
            })
            if checksum in entry and entry[checksum] != item["sha256"]:
                raise PipelineError(f"Conflicting approved {side} images for one edition")
            info = image_info(item["bytes"])
            thumb, width, height = thumbnail(item["bytes"])
            thumb_hash = digest(thumb)
            url = "/nba-art/" + item["sha256"] + "." + info["format"]
            thumb_url = "/nba-art/" + thumb_hash + ".webp"
            files[url], files[thumb_url] = item["bytes"], thumb
            art = {"source": row["source_url"], "sourceUrl": row["source_url"], "originalUrl": url,
                   "treatment": "original", "publicDisplay": True, "permissionReference": source["permissionReference"]}
            entry.update({picture: url, small: thumb_url, checksum: item["sha256"], small_checksum: thumb_hash,
                          width_key: width, height_key: height, side + "Art": art})
            if side == "front":
                entry.update(sourceUrl=art["sourceUrl"], permissionReference=art["permissionReference"])
    for url, data in files.items():
        atomic_write(root / "static" / url.lstrip("/"), data)
    manifest(root / PUBLIC, [variants[key] for key in sorted(variants)])
    private_art(root)
    return coverage_report(root)


def coverage_report(root):
    base = read(root / CHECKLIST)["cards"]
    private = {}
    for path in ("src/lib/data/nba-private-art.json", LOCAL):
        if (root / path).exists():
            for card in read(root / path)["cards"]:
                private.setdefault(card["id"], {}).update(card)
    public = {card["id"]: card for card in read(root / PUBLIC)["cards"]}
    all_art = {key: {**private.get(key, {}), **public.get(key, {})} for key in private.keys() | public.keys()}
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(["number", "player", "team", "officialChecklistPage", "privateFront", "privateSourceUrl",
                     "publicFront", "sourceUrl", "permissionReference", "privateBack", "privateBackSource",
                     "publicBack", "publicBackSource", "backPermissionReference", "frontStatus", "backStatus"])
    for card in base:
        key = "base:" + card["number"]
        local, approved, art = private.get(key, {}), public.get(key, {}), all_art.get(key, {})
        status = [
            art.get(side + "Art", {}).get("treatment", "original") if art.get(side + "Url") else "missing"
            for side in SIDES
        ]
        writer.writerow([card["number"], card["name"], card["team"], card["sourcePage"],
                         local.get("frontUrl", ""), local.get("sourceUrl") or local.get("source", ""),
                         approved.get("frontUrl", ""), approved.get("sourceUrl", ""), approved.get("permissionReference", ""),
                         local.get("backUrl", ""), local.get("backArt", {}).get("source", ""), approved.get("backUrl", ""),
                         approved.get("backArt", {}).get("source", ""), approved.get("backArt", {}).get("permissionReference", ""),
                         *status])
    atomic_write(root / "docs/nba-base-artwork.csv", buffer.getvalue().encode("utf-8-sig"))
    stats = {"baseCards": len(base)}
    for side in SIDES:
        suffix = side.capitalize() + "s"
        field = side + "Url"
        for label, art in (("public", public), ("private", private), ("real", all_art)):
            stats[label + "Base" + suffix] = sum(bool(art.get("base:" + c["number"], {}).get(field)) for c in base)
        stats["privatePreview" + suffix] = sum(bool(c.get(field)) for c in private.values())
        stats["public" + suffix] = sum(bool(c.get(field)) for c in public.values())
        stats["aiRestoredBase" + suffix] = sum(
            all_art.get("base:" + c["number"], {}).get(side + "Art", {}).get("treatment") == "ai-restored" for c in base)
        stats["aiRestored" + suffix] = sum(c.get(side + "Art", {}).get("treatment") == "ai-restored" for c in all_art.values())
    return stats
