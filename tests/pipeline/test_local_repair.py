from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from PIL import Image, ImageDraw

from pipeline.local_repair import assemble_repair, repair_inputs
from pipeline.media import verify_protected_pixels
from pipeline.security import PipelineError


class LocalRepairTests(TestCase):
    def test_edit_inputs_and_composite_leave_printed_pixels_intact(self):
        with TemporaryDirectory() as work:
            root = Path(work)
            scan, mask, candidate = (root / name for name in ("scan.png", "mask.png", "draft.png"))
            Image.new("RGB", (80, 112), "#102938").save(scan)
            editable = Image.new("L", (80, 112), 0)
            ImageDraw.Draw(editable).rectangle((65, 98, 72, 108), fill=255)
            editable.save(mask)
            Image.new("RGB", (160, 224), "#664ab0").save(candidate)
            provider_input = repair_inputs(scan, mask, root / "edit")
            with Image.open(provider_input["mask"]) as alpha:
                self.assertEqual(alpha.getpixel((70, 103))[3], 0)
                self.assertEqual(alpha.getpixel((20, 103))[3], 255)
            output = root / "repair.png"
            result = assemble_repair(scan, mask, candidate, output)
            self.assertEqual(result["editablePixels"], 88)
            self.assertEqual(result["status"], "visual-review-required")
            self.assertEqual(
                verify_protected_pixels(scan.read_bytes(), output.read_bytes(), mask.read_bytes()),
                80 * 112 - 88,
            )
            with Image.open(output) as repair:
                self.assertEqual(repair.getpixel((70, 103)), (102, 74, 176, 255))
                self.assertEqual(repair.getpixel((20, 103)), (16, 41, 56, 255))

    def test_rejects_wrong_crop_and_disallows_replacing_the_source(self):
        with TemporaryDirectory() as work:
            root = Path(work)
            scan, mask, draft, output = (root / n for n in ("scan.png", "mask.png", "draft.png", "out.png"))
            Image.new("RGB", (80, 112)).save(scan)
            editable = Image.new("L", (80, 112))
            editable.putpixel((0, 0), 255)
            editable.save(mask)
            Image.new("RGB", (112, 80), "white").save(draft)
            with self.assertRaisesRegex(PipelineError, "aspect ratio"):
                assemble_repair(scan, mask, draft, output)
            with self.assertRaisesRegex(PipelineError, "separate"):
                assemble_repair(scan, mask, draft, scan)
            self.assertFalse(output.exists())
