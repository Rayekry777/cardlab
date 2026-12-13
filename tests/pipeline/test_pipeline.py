"""Offline safety/regression tests. No third-party APIs or external DNS are used."""
from __future__ import annotations

import base64
import copy
import json
import sqlite3
import struct
import tempfile
import unittest
import zlib
from pathlib import Path
from unittest.mock import patch

from pipeline import ai
from pipeline.__main__ import main
from pipeline.assets import image_info, prepare
from pipeline.core import build, human_review, ingest, publish, safe_version
from pipeline.evidence import claim_for, ingest_evidence, review_evidence
from pipeline.security import PipelineError, SourceRegistry, canonical, checked_url, digest, fetch_bytes
from pipeline.storage import Store
from pipeline.validation import release_readiness, validate_dataset


def png_chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


PNG = b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + png_chunk(b"IDAT", zlib.compress(b"\x00\xff\x00\x00")) + png_chunk(b"IEND", b"")
IDENTITY = {"cardId": "card-1", "name": "Test Player", "number": "1", "language": "en", "materialId": "matte"}


def dataset():
    proof = {"type": "official", "reviewStatus": "verified", "productId": "product-1", "packaging": "hobby-1", "retrievedAt": "2026-11-18T00:00:00Z", "url": "https://evidence.example.org/rules", "excerpt": "One card per pack. Card 1 is the complete test pool."}
    return {"schemaVersion": 1, "version": "input", "mode": "real",
            "product": {"id": "product-1", "name": "Licensed test fixture", "category": "basketball", "brand": "Fixture", "series": "Fixture", "language": "en", "market": "test", "packaging": "hobby-1", "packSize": 1},
            "cards": [{"id": "card-1", "name": "Test Player", "number": "1", "rarity": "base", "materialId": "matte", "variantId": "base", "artworkKey": "a1", "imageAssetId": "image-1", "imageKind": "real-scan"}],
            "materials": [{"id": "matte", "name": "Matte", "effect": "matte"}],
            "imageAssets": [{"id": "image-1", "url": "/input.png", "sourceUrl": "https://assets.example.org/card/1", "usageBasis": "permission", "rightsCleared": True, "sha256": digest(PNG), "kind": "real-scan"}],
            "rules": {"modelVersion": "fixture-1", "kind": "slot-weighted", "independentPacks": True, "slots": [{"id": "base", "label": "Base", "count": 1, "semantics": "weighted-card-per-slot", "basis": "official", "evidenceIds": ["probability"], "entries": [{"cardId": "card-1", "weight": 1}]}]},
            "evidence": [{**proof, "id": "pack", "title": "Packaging", "event": "pack-structure"}, {**proof, "id": "probability", "title": "Exact per card probability", "event": "card-per-slot"}],
            "coverage": {"cardsComplete": True, "materialsComplete": True, "packRulesComplete": True, "probabilitiesComplete": True, "rightsCleared": True}}


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.registry_path = self.root / "sources.json"
        self.source = {"id": "licensed", "enabled": True, "allowLocal": True, "allowAiProcessing": True, "allowDerivatives": True, "permissionStatus": "approved", "usageBasis": "permission", "rightsCleared": True, "permissionReference": "Written fixture permission", "allowedHosts": ["assets.example.org", "evidence.example.org"], "purpose": "real"}
        self.write_registry()
        self.store = Store(self.root / "data")
        self.addCleanup(self.store.close)
        self.registry = SourceRegistry(self.registry_path)
        (self.root / "scan.png").write_bytes(PNG)
        self.input = self.root / "input.json"
        self.input.write_bytes(canonical([{**IDENTITY, "imageAssetId": "image-1", "sourceUrl": "https://assets.example.org/card/1", "imagePath": "scan.png"}]))
        self.catalog = self.root / "catalog.json"
        self.rules = self.root / "rules.json"
        self.write_dataset(dataset())
        self.evidence_bytes = b"Licensed offline fixture: one card per pack, one complete pool entry, independently sampled packs."
        (self.root / "official.txt").write_bytes(self.evidence_bytes)
        self.evidence_bundle = self.root / "evidence-bundle.json"
        self.write_evidence_bundle()

    def write_registry(self):
        self.registry_path.write_bytes(canonical({"schemaVersion": 1, "sources": [self.source]}))

    def write_dataset(self, value):
        self.catalog.write_bytes(canonical(value))
        self.rules.write_bytes(canonical(value["rules"]))

    def write_evidence_bundle(self):
        value = dataset()
        self.evidence_bundle.write_bytes(canonical({"productId": value["product"]["id"], "packaging": value["product"]["packaging"], "rules": value["rules"], "evidence": [{"evidence": evidence, "sourcePath": "official.txt"} for evidence in value["evidence"]]}))

    def evidence_approved(self):
        result = ingest_evidence(self.store, self.registry, self.evidence_bundle, "licensed")
        for claim in result["claims"]:
            review_evidence(self.store, self.registry, claim["id"], True, "Matched full rule values and product packaging to original fixture source document.")
        return result

    def approved(self):
        result = ingest(self.store, self.registry, str(self.input), "licensed")
        self.assertEqual(result["records"], 1)
        self.assertEqual(prepare(self.store, self.registry)["prepared"], 1)
        record_id = self.store.latest_records()[0]["id"]
        human_review(self.store, self.registry, record_id, True, "Matched source identity and checked usage permission.")
        self.evidence_approved()
        return record_id

    def test_full_release_publish_rollback_and_hashes(self):
        self.approved()
        first = build(self.store, self.registry, "v1", self.catalog, self.rules)
        manifest = publish(self.store, self.registry, "v1")
        self.assertEqual(first["sha256"], manifest["sha256"])
        public = self.store.root / "public/data"
        raw = (public / "releases/v1/dataset.json").read_bytes()
        self.assertEqual(digest(raw), manifest["sha256"])
        self.assertIn("/data/releases/v1/assets/", json.loads(raw)["imageAssets"][0]["url"])
        build(self.store, self.registry, "v2", self.catalog, self.rules)
        publish(self.store, self.registry, "v2")
        publish(self.store, self.registry, "v1", rollback=True)
        self.assertEqual(json.loads((public / "current.json").read_bytes())["version"], "v1")
        self.assertTrue((self.store.root / "releases/v1/snapshots/sources.json").is_file())
        self.assertTrue((self.store.root / "reports/v2/diff.json").is_file())

    def test_dry_run_never_creates_release_or_manifest(self):
        self.approved()
        self.assertTrue(build(self.store, self.registry, "v1", self.catalog, self.rules, True)["ready"])
        self.assertFalse((self.store.root / "releases/v1").exists())
        build(self.store, self.registry, "v1", self.catalog, self.rules)
        self.assertTrue(publish(self.store, self.registry, "v1", True)["dryRun"])
        self.assertFalse((self.store.root / "public/data/current.json").exists())

    def test_failed_build_and_ai_leave_current_untouched(self):
        self.approved()
        build(self.store, self.registry, "v1", self.catalog, self.rules)
        publish(self.store, self.registry, "v1")
        current = self.store.root / "public/data/current.json"
        before = current.read_bytes()
        value = dataset()
        value["coverage"]["cardsComplete"] = False
        self.write_dataset(value)
        with self.assertRaises(PipelineError):
            build(self.store, self.registry, "broken", self.catalog, self.rules)
        self.assertEqual(current.read_bytes(), before)
        self.assertFalse((self.store.root / "releases/broken").exists())
        with patch.dict("os.environ", {}, clear=True):
            with self.assertRaises(PipelineError):
                ai.analyze(self.store, PNG, IDENTITY)
        self.assertEqual(current.read_bytes(), before)

    def test_unknown_source_permission_and_missing_reference_blocked(self):
        for field, value in (("enabled", False), ("permissionStatus", "pending"), ("rightsCleared", False), ("permissionReference", ""), ("allowLocal", False)):
            with self.subTest(field=field):
                original = self.source[field]
                self.source[field] = value
                self.write_registry()
                with self.assertRaises(PipelineError):
                    ingest(self.store, SourceRegistry(self.registry_path), str(self.input), "licensed")
                self.source[field] = original
        with self.assertRaises(PipelineError):
            ingest(self.store, self.registry, str(self.input), "unknown")

    def test_missing_image_and_invalid_identity_quarantine(self):
        self.input.write_bytes(canonical([{**IDENTITY}]))
        ingest(self.store, self.registry, str(self.input), "licensed")
        self.assertEqual(prepare(self.store, self.registry)["quarantine"], 1)
        row = self.store.latest_records()[0]
        with self.assertRaises(PipelineError):
            human_review(self.store, self.registry, row["id"], True, "I tried approving a missing image.")

    def test_requested_missing_ai_or_ocr_quarantines(self):
        ingest(self.store, self.registry, str(self.input), "licensed")
        with patch.dict("os.environ", {}, clear=True):
            result = prepare(self.store, self.registry, use_vision=True)
        self.assertEqual(result["quarantine"], 1)
        self.assertIn("not configured", self.store.latest_records()[0]["review_detail"])
        with patch.dict("sys.modules", {"pytesseract": None}):
            result = prepare(self.store, self.registry, require_ocr=True)
        self.assertEqual(result["quarantine"], 1)
        self.assertIn("OCR requested", self.store.latest_records()[0]["review_detail"])

    def test_content_addressed_originals_and_idempotency(self):
        first = ingest(self.store, self.registry, str(self.input), "licensed")
        second = ingest(self.store, self.registry, str(self.input), "licensed")
        self.assertEqual(first["ingestId"], second["ingestId"])
        self.assertTrue(second["duplicate"])
        self.assertEqual(self.store.original(digest(PNG)), PNG)
        (self.store.root / "originals" / digest(PNG)[:2] / digest(PNG)).write_bytes(b"tampered")
        with self.assertRaises(PipelineError):
            self.store.blob(PNG)

    def test_audit_and_reviews_are_append_only(self):
        self.approved()
        for table in ("audit", "reviews", "ingests", "records", "schema_migrations", "evidence_imports", "evidence_reviews"):
            with self.subTest(table=table):
                with self.assertRaises(sqlite3.IntegrityError):
                    self.store.db.execute(f"DELETE FROM {table}")
                self.store.db.rollback()

    def test_release_requires_approved_matching_identity_and_source_snapshot(self):
        ingest(self.store, self.registry, str(self.input), "licensed")
        prepare(self.store, self.registry)
        with self.assertRaises(PipelineError):
            build(self.store, self.registry, "unreviewed", self.catalog, self.rules)
        human_review(self.store, self.registry, self.store.latest_records()[0]["id"], True, "Checked identity and written permission.")
        value = dataset()
        value["cards"][0]["name"] = "Invented identity"
        self.write_dataset(value)
        with self.assertRaises(PipelineError):
            build(self.store, self.registry, "mismatch", self.catalog, self.rules)
        self.write_dataset(dataset())
        self.source["permissionReference"] = "Different grant"
        self.write_registry()
        with self.assertRaises(PipelineError):
            build(self.store, SourceRegistry(self.registry_path), "changed-source", self.catalog, self.rules)

    def test_demo_cannot_publish_as_real(self):
        self.approved()
        value = dataset()
        value["mode"] = "demo"
        value["product"]["demo"] = True
        self.write_dataset(value)
        build(self.store, self.registry, "demo-v1", self.catalog, self.rules)
        with self.assertRaisesRegex(PipelineError, "Demo datasets"):
            publish(self.store, self.registry, "demo-v1")
        self.assertFalse((self.store.root / "public/data/current.json").exists())

    def test_release_versions_immutable_and_traversal_rejected(self):
        self.approved()
        build(self.store, self.registry, "v1", self.catalog, self.rules)
        with self.assertRaises(PipelineError):
            build(self.store, self.registry, "v1", self.catalog, self.rules)
        for version in ("../outside", "v/2", "..", "", "/absolute", "a" * 81):
            with self.assertRaises(PipelineError):
                safe_version(version)

    def test_tampered_release_or_public_assets_do_not_switch_current(self):
        self.approved()
        build(self.store, self.registry, "v1", self.catalog, self.rules)
        publish(self.store, self.registry, "v1")
        current = self.store.root / "public/data/current.json"
        before = current.read_bytes()
        build(self.store, self.registry, "v2", self.catalog, self.rules)
        asset = next((self.store.root / "releases/v2/assets").iterdir())
        original = asset.read_bytes()
        asset.write_bytes(b"changed")
        with self.assertRaises(PipelineError):
            publish(self.store, self.registry, "v2")
        self.assertEqual(current.read_bytes(), before)
        asset.write_bytes(original)
        publish(self.store, self.registry, "v2")
        publish(self.store, self.registry, "v1", rollback=True)
        before = current.read_bytes()
        next((self.store.root / "public/data/releases/v2/assets").iterdir()).write_bytes(b"changed")
        with self.assertRaises(PipelineError):
            publish(self.store, self.registry, "v2")
        self.assertEqual(current.read_bytes(), before)

    def test_full_pool_rules_evidence_and_rights_gates(self):
        self.assertEqual(validate_dataset(dataset()), [])
        self.assertEqual(release_readiness(dataset()), [])
        for mutation in (
            lambda d: d["rules"]["slots"][0].update(basis="assumed"),
            lambda d: d["evidence"][0].update(packaging="different-retail-pack"),
            lambda d: d["imageAssets"][0].update(rightsCleared=False),
            lambda d: d["imageAssets"][0].update(kind="original-demo"),
            lambda d: d["rules"]["slots"][0]["entries"][0].update(weight=-1),
            lambda d: d["rules"].update(independentPacks=False),
            lambda d: d["evidence"][1].update(event="category-per-slot"),
            lambda d: d["cards"].append({**d["cards"][0], "id": "extra", "artworkKey": "extra"}),
        ):
            value = dataset()
            mutation(value)
            self.assertTrue(release_readiness(value))

    def test_mixed_category_weights_must_match(self):
        value = dataset()
        slot = value["rules"]["slots"][0]
        slot["basis"] = "mixed"
        slot["categoryRules"] = [{"id": "all", "label": "All", "cardIds": ["card-1"], "probability": 1, "evidenceIds": ["probability"], "withinCategory": "uniform-assumption"}]
        self.assertEqual(validate_dataset(value), [])
        slot["categoryRules"][0]["probability"] = .5
        self.assertTrue(validate_dataset(value))

    def test_cyclic_derivation_rejected(self):
        value = dataset()
        value["imageAssets"][0].update(kind="derived-visual", derivedFrom="image-1")
        self.assertTrue(validate_dataset(value))

    def test_display_alias_and_artwork_identity_cannot_bypass_reviews(self):
        value = dataset()
        value["cards"][0]["imageUrl"] = "/unreviewed.png"
        self.assertTrue(release_readiness(value))
        value = dataset()
        value["cards"][0]["backImageUrl"] = "/unreviewed-back.png"
        self.assertTrue(release_readiness(value))
        value = dataset()
        value["cards"].append({**value["cards"][0], "id": "card-2", "artworkKey": "different-artwork"})
        value["rules"]["slots"][0]["entries"].append({"cardId": "card-2", "weight": 1})
        self.assertTrue(any("inconsistent artwork" in error for error in release_readiness(value)))

    def test_malformed_nested_fields_return_validation_errors(self):
        base = dataset()
        paths = []
        def walk(value, path=()):
            if isinstance(value, dict):
                for key, item in value.items():
                    paths.append(path + (key,))
                    walk(item, path + (key,))
            elif isinstance(value, list):
                for key, item in enumerate(value):
                    paths.append(path + (key,))
                    walk(item, path + (key,))
        walk(base)
        for path in paths:
            for replacement in (None, {}, [], True, 1, ""):
                value = copy.deepcopy(base)
                current = value
                for key in path[:-1]:
                    current = current[key]
                current[path[-1]] = replacement
                with self.subTest(path=path, replacement=replacement):
                    self.assertIsInstance(validate_dataset(value), list)

    def test_cli_report_and_missing_source_job(self):
        args = ["--data-dir", str(self.root / "cli"), "--sources", str(self.registry_path)]
        with patch("sys.stdout", new=__import__("io").StringIO()):
            self.assertEqual(main([*args, "report"]), 0)
        config = self.root / "monthly.json"
        config.write_text('{"jobs": []}', encoding="utf-8")
        with patch("sys.stderr", new=__import__("io").StringIO()):
            self.assertEqual(main([*args, "scheduled-dry-run", "--config", str(config)]), 1)

    def test_raster_validation_does_not_accept_html(self):
        self.assertEqual(image_info(PNG)["format"], "png")
        with self.assertRaises(PipelineError):
            image_info(b"<html>not a scan</html>")

    def test_full_decode_rejects_fake_webp_corrupt_png_and_missing_decoder(self):
        with self.assertRaises(PipelineError):
            image_info(b"RIFF\x00\x00\x00\x00WEBP")
        corrupt = bytearray(PNG)
        corrupt[-5] ^= 255
        with self.assertRaises(PipelineError):
            image_info(bytes(corrupt))
        with patch.dict("sys.modules", {"PIL": None}):
            with self.assertRaisesRegex(PipelineError, "decoder unavailable"):
                image_info(PNG)
        ingest(self.store, self.registry, str(self.input), "licensed")
        with patch.dict("sys.modules", {"PIL": None}):
            self.assertEqual(prepare(self.store, self.registry)["quarantine"], 1)

    def test_decoder_loads_supported_formats(self):
        import io
        from PIL import Image
        for image_format in ("PNG", "JPEG", "WEBP"):
            with self.subTest(image_format=image_format):
                stream = io.BytesIO()
                Image.new("RGB", (2, 2), (12, 34, 56)).save(stream, format=image_format)
                self.assertEqual(image_info(stream.getvalue())["format"], image_format.lower())

    def test_bundle_path_traversal_absolute_and_symlink_escape_blocked(self):
        bundle = self.root / "bundle"
        bundle.mkdir()
        bundle_input = bundle / "records.json"
        for path in ("../scan.png", str(self.root / "scan.png")):
            bundle_input.write_bytes(canonical([{**IDENTITY, "imagePath": path}]))
            with self.assertRaisesRegex(PipelineError, "escapes"):
                ingest(self.store, self.registry, str(bundle_input), "licensed")
        link = bundle / "linked.png"
        try:
            link.symlink_to(self.root / "scan.png")
        except (OSError, NotImplementedError):
            pass  # Windows accounts without symlink permission still test traversal.
        else:
            bundle_input.write_bytes(canonical([{**IDENTITY, "imagePath": "linked.png"}]))
            with self.assertRaisesRegex(PipelineError, "escapes"):
                ingest(self.store, self.registry, str(bundle_input), "licensed")
        allowed = self.root / "trusted"
        allowed.mkdir()
        (allowed / "permitted.png").write_bytes(PNG)
        self.source["allowLocalRoots"] = [str(allowed)]
        self.write_registry()
        bundle_input.write_bytes(canonical([{**IDENTITY, "imagePath": str(allowed / "permitted.png")}]))
        self.assertEqual(ingest(self.store, SourceRegistry(self.registry_path), str(bundle_input), "licensed")["records"], 1)

    def test_inline_evidence_flags_cannot_fabricate_official_odds(self):
        self.approved()
        for mutation in (
            lambda value: value["evidence"][0].update(url="https://invented-source.invalid/not-a-publisher"),
            lambda value: value["evidence"][1].update(excerpt="Invented official assertion"),
            lambda value: value["rules"]["slots"][0]["entries"][0].update(weight=2),
        ):
            value = dataset()
            mutation(value)
            self.write_dataset(value)
            with self.assertRaises(PipelineError):
                build(self.store, self.registry, "fabricated", self.catalog, self.rules)
        bundle = json.loads(self.evidence_bundle.read_bytes())
        bundle["evidence"][0]["evidence"]["url"] = "https://invented-source.invalid/not-a-publisher"
        self.evidence_bundle.write_bytes(canonical(bundle))
        with self.assertRaisesRegex(PipelineError, "outside"):
            ingest_evidence(self.store, self.registry, self.evidence_bundle, "licensed")

    def test_unreviewed_or_tampered_evidence_snapshot_blocks_release(self):
        ingest(self.store, self.registry, str(self.input), "licensed")
        prepare(self.store, self.registry)
        human_review(self.store, self.registry, 1, True, "Source image identity reviewed against fixture original.")
        ingest_evidence(self.store, self.registry, self.evidence_bundle, "licensed")
        with self.assertRaises(PipelineError):
            build(self.store, self.registry, "unreviewed-proof", self.catalog, self.rules)
        self.evidence_approved()
        build(self.store, self.registry, "v1", self.catalog, self.rules)
        publish(self.store, self.registry, "v1")
        before = (self.store.root / "public/data/current.json").read_bytes()
        build(self.store, self.registry, "v2", self.catalog, self.rules)
        snapshot = next((self.store.root / "releases/v2/snapshots/evidence").iterdir())
        snapshot.write_bytes(b"modified official source")
        with self.assertRaises(PipelineError):
            publish(self.store, self.registry, "v2")
        self.assertEqual((self.store.root / "public/data/current.json").read_bytes(), before)

    def test_ai_primary_review_and_pinned_evidence_allow_automatic_publish(self):
        value = dataset()
        self.source["approvedEvidenceClaims"] = [digest(canonical(claim_for(value, evidence, digest(self.evidence_bytes)))) for evidence in value["evidence"]]
        self.write_registry()
        self.registry = SourceRegistry(self.registry_path)
        ingest(self.store, self.registry, str(self.input), "licensed")
        ok = {"approved": True, "identity": IDENTITY}
        adapters = {"vision": FakeAdapter("vision", [ok]), "verifier": FakeAdapter("verifier", [ok])}
        with patch("pipeline.ai.Adapter.from_env", side_effect=lambda role: adapters[role]):
            result = prepare(self.store, self.registry, use_vision=True)
        self.assertEqual(result["approved"], 1)
        self.assertEqual(self.store.latest_records()[0]["review_status"], "approved")
        claims = ingest_evidence(self.store, self.registry, self.evidence_bundle, "licensed")
        self.assertTrue(all(item["status"] == "approved" for item in claims["claims"]))
        build(self.store, self.registry, "automatic", self.catalog, self.rules)
        self.assertEqual(publish(self.store, self.registry, "automatic")["mode"], "real")

    def test_ai_scope_and_human_rejection_remain_binding(self):
        self.source["allowAiProcessing"] = False
        self.write_registry()
        self.registry = SourceRegistry(self.registry_path)
        ingest(self.store, self.registry, str(self.input), "licensed")
        with patch("pipeline.ai.analyze") as analyze:
            self.assertEqual(prepare(self.store, self.registry, use_vision=True)["quarantine"], 1)
            analyze.assert_not_called()
        value = dataset()
        self.source["approvedEvidenceClaims"] = [digest(canonical(claim_for(value, evidence, digest(self.evidence_bytes)))) for evidence in value["evidence"]]
        self.write_registry()
        self.registry = SourceRegistry(self.registry_path)
        claims = ingest_evidence(self.store, self.registry, self.evidence_bundle, "licensed")
        first_id = claims["claims"][0]["id"]
        review_evidence(self.store, self.registry, first_id, False, "Source mapping failed optional spot-check; keep it rejected.")
        rerun = ingest_evidence(self.store, self.registry, self.evidence_bundle, "licensed")
        self.assertEqual(rerun["claims"][0]["status"], "rejected")


class NetworkTests(unittest.TestCase):
    def test_private_ipv6_mixed_dns_and_unlisted_hosts_rejected(self):
        for addresses in (["127.0.0.1"], ["10.0.0.1"], ["::1"], ["169.254.169.254"], ["93.184.216.34", "192.168.1.2"]):
            with self.subTest(addresses=addresses), patch("pipeline.security.socket.getaddrinfo", return_value=[(2, 1, 6, "", (address, 443)) for address in addresses]):
                with self.assertRaises(PipelineError):
                    checked_url("https://assets.example.org/image", {"allowedHosts": ["assets.example.org"]})
        for url in ("https://user:key@assets.example.org/", "http://assets.example.org/", "https://assets.example.org:8443/", "https://unlisted.example.org/", "https://assets.example.org.evil.org/"):
            with self.assertRaises(PipelineError):
                checked_url(url, {"allowedHosts": ["assets.example.org"]})

    def test_topps_tcdb_automatic_access_always_blocked(self):
        for domain in ("topps.com", "www.topps.com", "de.topps.fr", "tcdb.com", "www.tcdb.com"):
            with self.assertRaisesRegex(PipelineError, "Automatic crawling"):
                checked_url("https://" + domain + "/", {"allowedHosts": [domain]})

    def test_redirect_rechecked_and_403_not_bypassed(self):
        class Response:
            status = 302
            def getheader(self, name):
                return "https://private.example.org/secret"
            def read(self, amount):
                return b""
        class Connection:
            count = 0
            def __init__(self, *args, **kwargs):
                Connection.count += 1
            def request(self, *args, **kwargs):
                pass
            def getresponse(self):
                return Response()
            def close(self):
                pass
        with patch("pipeline.security.socket.getaddrinfo", return_value=[(2, 1, 6, "", ("93.184.216.34", 443))]), patch("pipeline.security.http.client.HTTPSConnection", Connection):
            with self.assertRaisesRegex(PipelineError, "allowlist"):
                fetch_bytes("https://assets.example.org/start", {"allowedHosts": ["assets.example.org"]})
            self.assertEqual(Connection.count, 1)
            Response.status = 403
            with self.assertRaisesRegex(PipelineError, "HTTP 403"):
                fetch_bytes("https://assets.example.org/start", {"allowedHosts": ["assets.example.org"]})
            self.assertEqual(Connection.count, 2)


class FakeAdapter:
    def __init__(self, role, responses, provider=None):
        self.identity = {"role": role, "provider": provider or role, "model": "test"}
        self.responses = responses
        self.calls = 0
    def request(self, payload):
        self.calls += 1
        return self.responses[min(self.calls - 1, len(self.responses) - 1)]


class AdapterTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.store = Store(Path(self.temporary.name))
        self.addCleanup(self.store.close)
        self.ok = {"approved": True, "identity": IDENTITY, "preservesOriginal": True, "kind": "texture"}

    def test_independent_verifier_and_hash_cache(self):
        vision = FakeAdapter("vision", [self.ok])
        verifier = FakeAdapter("verifier", [self.ok])
        for _ in range(2):
            self.assertTrue(ai.analyze(self.store, PNG, IDENTITY, vision, verifier)["identityConfirmed"])
        self.assertEqual(vision.calls, 1)
        self.assertEqual(verifier.calls, 1)
        with self.assertRaisesRegex(PipelineError, "independent"):
            ai.analyze(self.store, PNG, IDENTITY, vision, FakeAdapter("verifier", [self.ok], provider="vision"))

    def test_identity_cannot_be_invented(self):
        bad = {"approved": True, "identity": {**IDENTITY, "name": "Invented Player"}}
        with self.assertRaisesRegex(PipelineError, "identity mismatch"):
            ai.analyze(self.store, PNG, IDENTITY, FakeAdapter("vision", [bad]), FakeAdapter("verifier", [self.ok]))

    def test_generation_only_layers_and_max_two_edits(self):
        generator = FakeAdapter("generation", [{"imageBase64": base64.b64encode(PNG).decode()}])
        verifier = FakeAdapter("verifier", [{**self.ok, "preservesOriginal": False}])
        with self.assertRaisesRegex(PipelineError, "two edits"):
            ai.generate(self.store, PNG, IDENTITY, "texture", generator, verifier)
        self.assertEqual(generator.calls, 3)
        self.assertLessEqual(verifier.calls, 3)
        for operation in ("real-scan", "card-identity", "remove-watermark"):
            with self.assertRaisesRegex(PipelineError, "restricted"):
                ai.generate(self.store, PNG, IDENTITY, operation, generator, verifier)

    def test_generation_preserves_original_and_derivation(self):
        source = self.store.blob(PNG)
        generator = FakeAdapter("generation", [{"imageBase64": base64.b64encode(PNG).decode()}])
        verifier = FakeAdapter("verifier", [self.ok])
        data, metadata = ai.generate(self.store, PNG, IDENTITY, "texture", generator, verifier)
        self.assertEqual(metadata["derivedFromSha256"], source)
        self.assertEqual(metadata["kind"], "derived-visual")
        self.assertEqual(self.store.original(source), PNG)
        self.assertEqual(data, PNG)

    def test_provider_error_never_exposes_secret(self):
        adapter = ai.Adapter("vision", "https://assets.example.org/vision", "fixture", "model", "super-secret-token", ("assets.example.org",))
        with patch("pipeline.ai.checked_url", return_value=("assets.example.org", 443, ["93.184.216.34"])), patch("pipeline.ai.http.client.HTTPSConnection") as connection:
            connection.return_value.getresponse.side_effect = OSError("super-secret-token")
            with self.assertRaises(PipelineError) as raised:
                adapter.request({"task": "test"})
        self.assertNotIn("super-secret-token", str(raised.exception))


if __name__ == "__main__":
    unittest.main()
