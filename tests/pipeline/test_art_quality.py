import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from pipeline.art_quality import RESEARCH, audit_art_quality
from pipeline.gallery import CHECKLIST, LOCAL, PUBLIC
from pipeline.security import PipelineError


class ArtworkQualityTests(unittest.TestCase):
    def test_checkout_without_private_research_keeps_official_coverage_and_rejects_corruption(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for filename, cards in ((CHECKLIST, [{"number": "1", "name": "Example"}]),
                                    ("src/lib/data/nba-private-art.json", []), (PUBLIC, [])):
                path = root / filename
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps({"cards": cards}), encoding="utf-8")
            self.assertEqual(audit_art_quality(root)["base"]["front"]["missing"], 1)
            (root / LOCAL).write_text("{broken", encoding="utf-8")
            with self.assertRaises(ValueError):
                audit_art_quality(root)
            (root / LOCAL).unlink()
            review = root / RESEARCH / "quality-candidates/reviews.json"
            review.parent.mkdir(parents=True)
            review.write_text("{}", encoding="utf-8")
            with self.assertRaises(KeyError):
                audit_art_quality(root)
            review.unlink()
            (root / PUBLIC).unlink()
            with self.assertRaises(FileNotFoundError):
                audit_art_quality(root)

    def test_scanner_names_stale_reviews_and_ownership_do_not_certify_a_picture(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)

            def put(path, value):
                target = root / path
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(json.dumps(value), encoding="utf-8")

            put(CHECKLIST, {"cards": [{"number": "1", "name": "Example"}]})
            put("src/lib/data/nba-private-art.json", {"cards": []})
            put(PUBLIC, {"cards": []})
            asset = root / "static/test.png"
            asset.parent.mkdir(exist_ok=True)
            Image.new("RGB", (760, 1000)).save(asset)
            sha = hashlib.sha256(asset.read_bytes()).hexdigest()
            card = {"id": "base:1", "number": "1", "name": "Example", "frontUrl": "/test.png",
                    "width": 760, "height": 1000, "sha256": sha, "sourceUrl": "https://example.test/scans/1"}
            put(LOCAL, {"cards": [card]})
            put(RESEARCH / "verified-nba-sides.json", {"cards": [
                {"variantId": "base", "number": "1", "side": "front", "file": "hobbyscan-base/example", "sha256": sha}
            ]})
            review = {"id": "base:1", "side": "front", "sha256": "0" * 64, "captureMethod": "documented-scan",
                      "visualReview": "passed", "glare": "none-interfering", "watermark": "none-observed"}
            review_path = RESEARCH / "quality-candidates/reviews.json"
            put(review_path, {"activeReviews": [review], "candidates": []})
            first = audit_art_quality(root)["base"]
            self.assertEqual(first["front"]["visual-review-pending"], 1)
            self.assertEqual(first["front"]["confirmedScan"], 0)
            self.assertEqual(first["back"]["missing"], 1)
            review["sha256"] = sha
            review["methodEvidence"] = "Equipment record for this physical scan."
            put(review_path, {"activeReviews": [review], "candidates": []})
            second = audit_art_quality(root)["base"]
            self.assertEqual(second["front"]["inspectReadyScan"], 1)
            self.assertEqual(second["front"]["public"], 0)
            Image.new("RGB", (760, 1000), "white").save(asset)
            with self.assertRaises(PipelineError):
                audit_art_quality(root)
