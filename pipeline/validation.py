"""Python release checks for src/lib/domain/types.ts and validation.ts.

Browser validation remains an independent trust boundary. This module additionally
requires stored, reviewed originals and a complete selectable real pool.
"""
from __future__ import annotations

import math
import re
from datetime import datetime


def text(value):
    return isinstance(value, str) and bool(value.strip())


def integer(value, lower=1, upper=100):
    return type(value) is int and lower <= value <= upper


def positive(value):
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def asset_url(value):
    return isinstance(value, str) and (bool(re.match(r"^https?://", value)) or (value.startswith("/") and not value.startswith("//")))


def validate_dataset(dataset) -> list[str]:
    errors = []
    if not isinstance(dataset, dict):
        return ["Dataset must be an object"]
    if dataset.get("schemaVersion") != 1 or type(dataset.get("schemaVersion")) is not int:
        errors.append("schemaVersion must be 1")
    if dataset.get("mode") not in ("demo", "real"):
        errors.append("Dataset mode must be demo or real")
    if not text(dataset.get("version")):
        errors.append("Dataset version is required")
    product = dataset.get("product")
    if not isinstance(product, dict):
        errors.append("Product is required")
        product = {}
    for key in ("id", "name", "brand", "series", "language", "market", "packaging"):
        if not text(product.get(key)):
            errors.append(f"Product {key} is required")
    if product.get("category") not in ("kpop", "pokemon", "basketball", "football"):
        errors.append("Unknown product category")
    if not integer(product.get("packSize")):
        errors.append("Product packSize must be an integer from 1 to 100")

    def indexed(key, required=False):
        values = dataset.get(key)
        result = {}
        if not isinstance(values, list) or (required and not values):
            errors.append(f"{key} must be {'a nonempty' if required else 'an'} array")
            return result
        for item in values:
            if not isinstance(item, dict) or not text(item.get("id")):
                errors.append(f"Invalid {key} record")
                continue
            if item["id"] in result:
                errors.append(f"Duplicate {key} ID: {item['id']}")
            result[item["id"]] = item
        return result

    assets = indexed("imageAssets")
    for asset_id, asset in assets.items():
        if not asset_url(asset.get("url")) or not text(asset.get("sourceUrl")) or asset.get("usageBasis") not in ("permission", "license", "original", "unknown", "quarantine") or type(asset.get("rightsCleared")) is not bool or not isinstance(asset.get("sha256"), str) or not re.fullmatch(r"[a-fA-F0-9]{64}", asset["sha256"]) or asset.get("kind") not in ("real-scan", "derived-visual", "original-demo"):
            errors.append(f"Invalid image asset: {asset_id}")
        if asset.get("kind") == "derived-visual" and not asset.get("derivedFrom"):
            errors.append(f"Derived visual requires original: {asset_id}")
        seen, current = {asset_id}, asset
        while "derivedFrom" in current:
            parent = current["derivedFrom"]
            if not isinstance(parent, str) or parent not in assets:
                errors.append(f"Missing derived original: {asset_id}")
                break
            if parent in seen:
                errors.append(f"Cyclic image derivation: {asset_id}")
                break
            seen.add(parent)
            current = assets[parent]
    materials = indexed("materials", True)
    for item in materials.values():
        if not text(item.get("name")) or item.get("effect") not in ("matte", "foil", "holo", "prism"):
            errors.append(f"Invalid material: {item['id']}")
        if "colors" in item and (not isinstance(item["colors"], list) or not all(text(c) for c in item["colors"])):
            errors.append(f"Invalid material colors: {item['id']}")
        for key in ("textureUrl", "maskUrl"):
            if key in item and not asset_url(item[key]):
                errors.append(f"Invalid material {key}: {item['id']}")
    cards = indexed("cards", True)
    for item in cards.values():
        if not all(text(item.get(key)) for key in ("name", "number", "rarity", "materialId", "variantId", "artworkKey")) or item.get("materialId") not in materials:
            errors.append(f"Invalid card identity or material: {item['id']}")
        for key in ("imageAssetId", "backImageAssetId"):
            if key in item and (not isinstance(item[key], str) or item[key] not in assets):
                errors.append(f"Missing card image reference: {item['id']}/{key}")
        front = assets.get(item.get("imageAssetId")) if isinstance(item.get("imageAssetId"), str) else None
        if front and item.get("imageKind") != front.get("kind"):
            errors.append(f"Card image kind differs from asset: {item['id']}")
        if "imageKind" in item and item["imageKind"] not in ("real-scan", "derived-visual", "original-demo"):
            errors.append(f"Invalid card imageKind: {item['id']}")
        if "artworkEvidenceIds" in item and (not isinstance(item["artworkEvidenceIds"], list) or not all(text(v) for v in item["artworkEvidenceIds"])):
            errors.append(f"Invalid artwork evidence: {item['id']}")
        if "description" in item and not isinstance(item["description"], str):
            errors.append(f"Invalid card description: {item['id']}")
        for key in ("imageUrl", "backImageUrl"):
            if key in item and not asset_url(item[key]):
                errors.append(f"Invalid card URL: {item['id']}/{key}")
    evidence = indexed("evidence")
    for item in evidence.values():
        if not text(item.get("title")) or item.get("type") not in ("official", "empirical", "assumption"):
            errors.append(f"Invalid evidence: {item['id']}")
        if "url" in item and (not isinstance(item["url"], str) or not re.match(r"^https?://", item["url"])):
            errors.append(f"Invalid evidence URL: {item['id']}")
    coverage = dataset.get("coverage", {})
    if not isinstance(coverage, dict):
        coverage = {}
    for key in ("cardsComplete", "materialsComplete", "packRulesComplete", "probabilitiesComplete", "rightsCleared"):
        if type(coverage.get(key)) is not bool:
            errors.append(f"Coverage {key} must be boolean")
    rules = dataset.get("rules")
    if not isinstance(rules, dict):
        return errors + ["Rules object is required"]
    if not text(rules.get("modelVersion")) or rules.get("kind") != "slot-weighted" or rules.get("independentPacks") is not True:
        errors.append("Rules require modelVersion, slot-weighted kind, and independentPacks=true")
    slots = rules.get("slots")
    if not isinstance(slots, list) or not slots:
        return errors + ["Rules require nonempty slots"]
    total_count, slot_ids = 0, set()
    for slot in slots:
        if not isinstance(slot, dict) or not text(slot.get("id")) or not text(slot.get("label")):
            errors.append("Invalid slot")
            continue
        sid = slot["id"]
        if sid in slot_ids:
            errors.append(f"Duplicate slot: {sid}")
        slot_ids.add(sid)
        if not integer(slot.get("count")):
            errors.append(f"Invalid slot count: {sid}")
        else:
            total_count += slot["count"]
        if slot.get("semantics") != "weighted-card-per-slot" or slot.get("basis") not in ("official", "estimated", "assumed", "mixed"):
            errors.append(f"Invalid slot semantics/basis: {sid}")
        ids = slot.get("evidenceIds")
        if not isinstance(ids, list) or not ids or not all(text(eid) and eid in evidence for eid in ids):
            errors.append(f"Missing slot evidence: {sid}")
        entries = slot.get("entries")
        if not isinstance(entries, list) or not entries:
            errors.append(f"Empty pool: {sid}")
            continue
        weights = {}
        for entry in entries:
            if not isinstance(entry, dict) or not text(entry.get("cardId")) or not positive(entry.get("weight")):
                errors.append(f"Invalid pool weight: {sid}")
                continue
            cid = entry["cardId"]
            if cid not in cards or cid in weights:
                errors.append(f"Unknown/duplicate pool card: {sid}/{cid}")
            weights[cid] = entry["weight"]
        total = sum(weights.values())
        if not positive(total):
            errors.append(f"Invalid weight total: {sid}")
        if slot.get("basis") == "mixed":
            categories = slot.get("categoryRules")
            if not isinstance(categories, list) or not categories:
                errors.append(f"Mixed slot requires categoryRules: {sid}")
                continue
            grouped, probability_sum = set(), 0
            for category in categories:
                if not isinstance(category, dict) or not text(category.get("id")) or not text(category.get("label")) or not positive(category.get("probability")) or category["probability"] > 1 or category.get("withinCategory") != "uniform-assumption" or not isinstance(category.get("cardIds"), list) or not category["cardIds"] or not all(text(cid) for cid in category["cardIds"]) or not isinstance(category.get("evidenceIds"), list) or not category["evidenceIds"] or not all(text(eid) and eid in evidence for eid in category["evidenceIds"]):
                    errors.append(f"Invalid mixed category: {sid}")
                    continue
                probability_sum += category["probability"]
                for cid in category["cardIds"]:
                    if cid in grouped or not positive(total) or abs(weights.get(cid, 0) / total - category["probability"] / len(category["cardIds"])) > 1e-10:
                        errors.append(f"Category/weight mismatch: {sid}/{cid}")
                    grouped.add(cid)
            if abs(probability_sum - 1) > 1e-10 or grouped != set(weights):
                errors.append(f"Mixed categories must cover entire slot and sum to 1: {sid}")
    if total_count != product.get("packSize"):
        errors.append("Slot counts must equal product packSize")
    return errors


def release_readiness(dataset) -> list[str]:
    errors = validate_dataset(dataset)
    if errors:
        return errors
    product = dataset["product"]
    if dataset["mode"] != "real" or product.get("demo") is True:
        errors.append("Demo datasets cannot be published as real")
    for key, complete in dataset["coverage"].items():
        if not complete:
            errors.append(f"Incomplete coverage: {key}")
    evidence = {item["id"]: item for item in dataset["evidence"]}

    def verified(eid, kind, event):
        item = evidence.get(eid, {})
        try:
            date = item.get("retrievedAt")
            if not isinstance(date, str):
                return False
            datetime.fromisoformat(date.replace("Z", "+00:00"))
        except ValueError:
            return False
        return item.get("type") == kind and item.get("reviewStatus") == "verified" and item.get("event") == event and item.get("productId") == product["id"] and item.get("packaging") == product["packaging"] and text(item.get("excerpt")) and (kind == "assumption" or bool(re.match(r"^https?://", item.get("url", ""))))

    if not any(verified(eid, "official", "pack-structure") for eid in evidence):
        errors.append("Missing verified official packaging structure")
    selectable = set()
    for slot in dataset["rules"]["slots"]:
        selectable.update(item["cardId"] for item in slot["entries"])
        if slot["basis"] == "official":
            if not any(verified(eid, "official", "card-per-slot") for eid in slot["evidenceIds"]):
                errors.append(f"Missing verified official per-card probability: {slot['id']}")
        elif slot["basis"] == "mixed":
            if not any(verified(eid, "assumption", "model-assumption") for eid in slot["evidenceIds"]):
                errors.append(f"Missing explicit uniform model assumption: {slot['id']}")
            for category in slot["categoryRules"]:
                if not any(verified(eid, "official", "category-per-slot") for eid in category["evidenceIds"]):
                    errors.append(f"Missing verified category probability: {category['id']}")
        else:
            errors.append(f"Estimated/assumed slot cannot enter real release: {slot['id']}")
    if selectable != {item["id"] for item in dataset["cards"]}:
        errors.append("Real card catalog must equal the complete selectable pool")
    assets = {item["id"]: item for item in dataset["imageAssets"]}
    artwork_counts, artwork_by_source = {}, {}
    for card in dataset["cards"]:
        artwork_counts[card["artworkKey"]] = artwork_counts.get(card["artworkKey"], 0) + 1
    for card in dataset["cards"]:
        if "imageAssetId" not in card:
            errors.append(f"Missing traceable front scan: {card['id']}")
        front = assets.get(card.get("imageAssetId"))
        if front:
            if "imageUrl" in card and card["imageUrl"] != front["url"]:
                errors.append(f"Card display image differs from reviewed asset: {card['id']}")
            origin = front
            while origin.get("derivedFrom"):
                origin = assets[origin["derivedFrom"]]
            known_artwork = artwork_by_source.get(origin["sha256"].lower())
            if known_artwork and known_artwork != card["artworkKey"]:
                errors.append(f"Identical original image has inconsistent artwork identity: {card['id']}")
            artwork_by_source[origin["sha256"].lower()] = card["artworkKey"]
        if "backImageUrl" in card and (not card.get("backImageAssetId") or card["backImageUrl"] != assets[card["backImageAssetId"]]["url"]):
            errors.append(f"Card back image differs from reviewed asset: {card['id']}")
        for key in ("imageAssetId", "backImageAssetId"):
            current = assets.get(card.get(key))
            while current:
                if not current["rightsCleared"] or current["usageBasis"] not in ("permission", "license") or not re.match(r"^https?://", current["sourceUrl"]) or current["kind"] == "original-demo":
                    errors.append(f"Image source/rights not cleared: {card['id']}/{current['id']}")
                current = assets.get(current.get("derivedFrom"))
        if artwork_counts[card["artworkKey"]] > 1 and not any(verified(eid, "official", "artwork-sharing") for eid in card.get("artworkEvidenceIds", [])):
            errors.append(f"Shared artwork needs verified official evidence: {card['id']}")
    return errors
