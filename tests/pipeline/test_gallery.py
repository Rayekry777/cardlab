import csv
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from pipeline import gallery
from pipeline.security import PipelineError, digest
from test_pipeline import PNG


class GalleryTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        path = self.root / gallery.CHECKLIST
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps({"cards": [{"number": "151", "name": "Anthony Edwards", "team": "Minnesota Timberwolves", "sourcePage": 3}]}))
        previews = self.root / gallery.PREVIEWS
        previews.mkdir(parents=True)
        (previews / "manifest.json").write_text('{"cards":[]}')
        card = {"cardId": "base:151", "productId": gallery.PRODUCT, "side": "front", "variantId": "base",
                "number": "151", "team": "Minnesota Timberwolves", "name": "Anthony Edwards", "materialId": "chrome"}
        self.item = {"derived": False, "sha256": digest(PNG), "bytes": PNG,
                     "row": {"payload": json.dumps(card), "source_url": "https://example.org/151"},
                     "source": {"purpose": "real", "usageBasis": "license", "allowedHosts": ["example.org"], "permissionReference": "Fixture grant", "publicWebDisplay": True}}
        mock = patch("pipeline.gallery.asset_records", return_value={"asset": [self.item]})
        mock.start()
        self.addCleanup(mock.stop)

    def test_exports_reviewed_front_and_separate_thumbnail_with_source(self):
        self.assertEqual(gallery.export_gallery(None, None, self.root)["publicBaseFronts"], 1)
        card = gallery.read(self.root / gallery.PUBLIC)["cards"][0]
        self.assertEqual((self.root / "static" / card["frontUrl"][1:]).read_bytes(), PNG)
        self.assertNotEqual(card["frontUrl"], card["thumbnailUrl"])
        with (self.root / "docs/nba-base-artwork.csv").open(encoding="utf-8-sig") as stream:
            self.assertEqual(next(csv.DictReader(stream))["permissionReference"], "Fixture grant")

    def test_private_grant_cannot_count_toward_public_coverage(self):
        self.item["source"]["publicWebDisplay"] = False
        self.assertEqual(gallery.export_gallery(None, None, self.root)["publicBaseFronts"], 0)

    def test_authorized_back_can_join_a_local_front_without_granting_rights_for_it(self):
        record = json.loads(self.item["row"]["payload"])
        self.item["row"]["payload"] = json.dumps({**record, "side": "back"})
        gallery.manifest(self.root / gallery.LOCAL, [{
            "id": "base:151", "frontUrl": "/previews/scan.webp", "sourceUrl": "https://example.org/private",
        }])
        stats = gallery.export_gallery(None, None, self.root)
        self.assertEqual((stats["publicBaseFronts"], stats["publicBaseBacks"]), (0, 1))
        self.assertEqual((stats["realBaseFronts"], stats["realBaseBacks"]), (1, 1))
        card, = gallery.read(self.root / gallery.PUBLIC)["cards"]
        self.assertNotIn("frontUrl", card)
        self.assertEqual(card["backArt"]["publicDisplay"], True)
        self.assertNotEqual(card["backThumbnailUrl"], card["backUrl"])
        with (self.root / "docs/nba-base-artwork.csv").open(encoding="utf-8-sig") as stream:
            row = next(csv.DictReader(stream))
            self.assertEqual((row["frontStatus"], row["backStatus"]), ("original", "original"))
            self.assertEqual((row["publicFront"], row["privateBack"]), ("", ""))

    def test_locally_imported_photos_appear_in_coverage_without_a_public_grant(self):
        self.item["source"]["publicWebDisplay"] = False
        local_path = self.root / gallery.LOCAL
        local_path.parent.mkdir(parents=True, exist_ok=True)
        gallery.manifest(local_path, [{
            "id": "base:151", "frontUrl": "/previews/nba-local/151.jpeg",
            "sourceUrl": "https://example.org/local/151", "reviewNote": "Private review details",
        }])
        stats = gallery.export_gallery(None, None, self.root)
        self.assertEqual((stats["privateBaseFronts"], stats["publicBaseFronts"]), (1, 0))
        with (self.root / "docs/nba-base-artwork.csv").open(encoding="utf-8-sig") as stream:
            row = next(csv.DictReader(stream))
        self.assertEqual(row["privateSourceUrl"], "https://example.org/local/151")
        self.assertEqual((row["publicFront"], row["permissionReference"]), ("", ""))
        self.assertNotIn("Private review details", row.values())

    def test_wrong_player_does_not_publish(self):
        record = json.loads(self.item["row"]["payload"])
        record["name"] = "Wrong Player"
        self.item["row"]["payload"] = json.dumps(record)
        with self.assertRaisesRegex(PipelineError, "official checklist"):
            gallery.export_gallery(None, None, self.root)
        self.assertFalse((self.root / gallery.PUBLIC).exists())
