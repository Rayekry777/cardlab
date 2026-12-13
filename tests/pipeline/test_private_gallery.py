import io
import json
from pathlib import Path
import tempfile
from concurrent.futures import ThreadPoolExecutor
import unittest
from unittest.mock import patch

from PIL import Image

from pipeline.gallery import CHECKLIST, PRODUCT, RELEASE
from pipeline.private_gallery import CATALOG, import_private_gallery
from pipeline.security import PipelineError, digest
from pipeline.storage import atomic_write


class PrivateGalleryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "project"
        self.scans = Path(self.temp.name) / "scans"
        self.scans.mkdir()
        self.players = [
            {"number": "1", "name": "Pascal Siakam", "team": "Indiana Pacers"},
            {"number": "2", "name": "Joel Embiid", "team": "Philadelphia 76ers"},
        ]
        self.write_json(self.root / CHECKLIST, {"cards": self.players})
        self.write_json(self.root / CATALOG, {"cards": []})
        self.rows = []
        for index, identity in enumerate(self.players):
            data = io.BytesIO()
            Image.new("RGB", (270, 380), ("pink", "blue")[index]).save(data, "PNG")
            file = f"arbitrary-name-{index}.png"
            (self.scans / file).write_bytes(data.getvalue())
            self.rows.append({**identity, "side": "front", "variantId": "base", "file": file,
                              "source": "Fixture test binder", "reviewNote": "Fixture edition mapping",
                              "sha256": digest(data.getvalue())})

    @staticmethod
    def write_json(path, document):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(document), encoding="utf8")

    def manifest(self, rows, name="cards.json"):
        path = self.scans / name
        self.write_json(path, {"schemaVersion": 1, "productId": PRODUCT, "cards": rows})
        return path

    def test_explicit_mapping_original_thumbnail_provenance_and_idempotent_merge(self):
        self.manifest(self.rows[:1])
        self.assertEqual(import_private_gallery(self.scans, self.root, True)["imported"], 1)
        self.assertFalse((self.root / "static/previews/nba-local").exists())
        first = import_private_gallery(self.scans, self.root)
        self.assertEqual(first["imported"], 1)
        manifest = self.manifest(self.rows)
        result = import_private_gallery(manifest, self.root)
        self.assertEqual((result["localBaseFronts"], result["skipped"]), (2, 1))
        before = (self.root / CATALOG).read_bytes()
        cards = json.loads(before)["cards"]
        for row, card in zip(self.rows, cards):
            self.assertEqual(card["id"], "base:" + row["number"])
            self.assertTrue(card["privateOnly"])
            self.assertEqual(card["source"], row["source"])
            self.assertEqual(card["reviewNote"], row["reviewNote"])
            original = self.root / "static" / card["frontUrl"][1:]
            thumb = self.root / "static" / card["thumbnailUrl"][1:]
            self.assertEqual(original.read_bytes(), (self.scans / row["file"]).read_bytes())
            self.assertEqual(digest(thumb.read_bytes()), card["thumbnailSha256"])
            with Image.open(thumb) as image:
                self.assertEqual(image.size, (213, 300))
                self.assertEqual(image.format, "WEBP")
        self.assertEqual(import_private_gallery(manifest, self.root)["skipped"], 2)
        self.assertEqual(before, (self.root / CATALOG).read_bytes())

    def test_wrong_side_edition_identity_hash_and_unsafe_path_do_not_publish_partial_batches(self):
        for delta in [{"side": "unknown"}, {"variantId": "base-refractor"}, {"name": "Other"}, {"number": "226"},
                      {"team": ""}, {"reviewNote": ""}, {"source": "https://user:password@example.com/"},
                      {"sha256": "0" * 64}, {"file": "../outside.jpg"}]:
            with self.subTest(delta=delta):
                with self.assertRaises(PipelineError):
                    import_private_gallery(self.manifest([self.rows[0], {**self.rows[1], **delta}]), self.root)
                self.assertEqual(json.loads((self.root / CATALOG).read_bytes())["cards"], [])
                self.assertFalse((self.root / "static/previews/nba-local").exists())

    def test_back_only_then_matched_front_preserves_independent_sources(self):
        back = {**self.rows[0], "side": "back", "source": "https://example.org/back"}
        self.assertEqual(import_private_gallery(self.manifest([back]), self.root)["localBaseFronts"], 0)
        front = {**self.rows[0], "file": self.rows[1]["file"], "sha256": self.rows[1]["sha256"]}
        import_private_gallery(self.manifest([front]), self.root)
        card, = json.loads((self.root / CATALOG).read_bytes())["cards"]
        self.assertNotEqual(card["thumbnailUrl"], card["backThumbnailUrl"])
        self.assertEqual(card["backArt"]["sourceUrl"], back["source"])
        self.assertEqual(card["frontArt"]["source"], front["source"])
        self.assertFalse(card["backArt"]["publicDisplay"])
        self.assertEqual(card["backWidth"], 270)

    def test_separate_crops_of_one_source_photo_can_supply_both_sides(self):
        with Image.new("RGB", (540, 380)) as spread:
            for i, row in enumerate(self.rows):
                with Image.open(self.scans / row["file"]) as scan:
                    spread.paste(scan, (i * 270, 0))
            spread.save(self.scans / "spread.png")
        front = {**self.rows[0], "originalFile": "spread.png"}
        back = {**front, "side": "back", "file": self.rows[1]["file"], "sha256": self.rows[1]["sha256"]}
        manifest = self.manifest([front, back])
        self.assertEqual(import_private_gallery(manifest, self.root)["imported"], 2)
        self.assertEqual(import_private_gallery(manifest, self.root)["skipped"], 2)
        card, = json.loads((self.root / CATALOG).read_bytes())["cards"]
        self.assertEqual(card["frontArt"]["originalUrl"], card["backArt"]["originalUrl"])
        self.assertNotEqual(card["frontUrl"], card["backUrl"])

    def test_parallel_and_insert_have_distinct_checklist_bindings(self):
        self.write_json(self.root / RELEASE, {"events": [
            {"id": "base-refractor", "label": "Base Refractors", "group": "base-cards"},
            {"id": "test-insert", "label": "Test Insert", "group": "inserts"}],
            "groups": {"base-cards": {"1": ["Pascal Siakam", "Indiana Pacers", False]},
                       "inserts": {"T-2": ["Joel Embiid", "Philadelphia 76ers", False]}}})
        rows = [{**self.rows[0], "variantId": "base-refractor", "side": "back"},
                {**self.rows[1], "variantId": "test-insert", "number": "T-2"}]
        result = import_private_gallery(self.manifest(rows), self.root)
        self.assertEqual((result["localBaseFronts"], result["localBaseBacks"]), (0, 0))
        cards = json.loads((self.root / CATALOG).read_bytes())["cards"]
        self.assertEqual({card["id"] for card in cards}, {"base-refractor:1", "test-insert:T-2"})
        with self.assertRaisesRegex(PipelineError, "checklist"):
            import_private_gallery(self.manifest([{**rows[1], "number": "2"}]), self.root)

    def test_ai_repair_retains_scan_and_cannot_change_protected_pixels(self):
        row = self.rows[0]
        import_private_gallery(self.manifest([row]), self.root)
        with Image.open(self.scans / row["file"]) as source:
            repaired = source.copy()
        repaired.putpixel((1, 1), (30, 50, 60))
        repaired.save(self.scans / "repair.png")
        mask = Image.new("L", repaired.size)
        mask.putpixel((1, 1), 255)
        mask.save(self.scans / "mask.png")
        updated = {**row, "treatment": "ai-restored", "restoredFile": "repair.png", "editableMaskFile": "mask.png"}
        import_private_gallery(self.manifest([updated]), self.root)
        self.assertEqual(import_private_gallery(self.manifest([row]), self.root)["skipped"], 1)
        card, = json.loads((self.root / CATALOG).read_bytes())["cards"]
        self.assertEqual(card["frontArt"]["originalSha256"], row["sha256"])
        self.assertEqual(card["frontArt"]["treatment"], "ai-restored")
        self.assertNotEqual(card["frontUrl"], card["frontArt"]["originalUrl"])
        repaired.putpixel((10, 10), (0, 0, 0))
        repaired.save(self.scans / "repair.png")
        with self.assertRaisesRegex(PipelineError, "protected source pixel"):
            import_private_gallery(self.manifest([updated]), self.root)

    def test_rejects_shared_originals_conflicting_editions_and_corrupt_stored_files(self):
        import_private_gallery(self.manifest(self.rows[:1]), self.root)
        original = self.rows[0]
        with self.assertRaisesRegex(PipelineError, "another card"):
            import_private_gallery(self.manifest([{**self.rows[1], "file": original["file"], "sha256": original["sha256"]}]), self.root)
        with self.assertRaisesRegex(PipelineError, "conflicting"):
            import_private_gallery(self.manifest([{**original, "file": self.rows[1]["file"], "sha256": self.rows[1]["sha256"]}]), self.root)
        path = json.loads((self.root / CATALOG).read_bytes())["cards"][0]["frontUrl"]
        (self.root / "static" / path[1:]).write_bytes(b"broken")
        with self.assertRaisesRegex(PipelineError, "hash"):
            import_private_gallery(self.manifest(self.rows), self.root)

    def test_hobby_sell_sheet_insert_and_its_thumbnail_cannot_be_claimed_as_base(self):
        self.write_json(self.root / "static/previews/topps-hobby-sheets/manifest.json", {
            "cards": [{"id": "clutch-gene:CG-2", "sha256": self.rows[0]["sha256"],
                       "thumbnailSha256": self.rows[1]["sha256"]}],
        })
        for row in self.rows:
            with self.subTest(number=row["number"]), self.assertRaisesRegex(PipelineError, "another card"):
                import_private_gallery(self.manifest([row]), self.root)
        self.assertEqual(json.loads((self.root / CATALOG).read_bytes())["cards"], [])

    def test_new_files_removed_if_atomic_manifest_switch_fails(self):
        import_private_gallery(self.manifest(self.rows[:1]), self.root)
        catalog = self.root / CATALOG
        before = catalog.read_bytes()
        media = self.root / "static/previews/nba-local"
        files = set(media.iterdir())

        def write(path, data):
            if path == catalog:
                raise OSError("simulated full disk")
            atomic_write(path, data)

        with patch("pipeline.private_gallery.atomic_write", side_effect=write), self.assertRaises(OSError):
            import_private_gallery(self.manifest(self.rows), self.root)
        self.assertEqual(catalog.read_bytes(), before)
        self.assertEqual(set(media.iterdir()), files)

    def test_concurrent_imports_merge_without_lost_cards(self):
        bundles = [self.manifest([row], f"bundle-{i}.json") for i, row in enumerate(self.rows)]
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda path: import_private_gallery(path, self.root), bundles))
        self.assertEqual(sum(row["imported"] for row in results), 2)
        self.assertEqual([card["id"] for card in json.loads((self.root / CATALOG).read_bytes())["cards"]], ["base:1", "base:2"])
