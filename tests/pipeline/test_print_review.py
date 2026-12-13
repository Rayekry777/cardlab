import importlib.util
import json
import tempfile
import unittest
from hashlib import sha256
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image
from pipeline.print_review import classify, import_decisions
try:
    import cv2
    import numpy as np
    from pipeline import print_optics as opt
except ImportError:
    cv2 = None


class ReviewTest(unittest.TestCase):
    def setUp(self):
        metrics = dict(acutance=.49, hotspotPixels=0, rim=[0]*4)
        self.face = dict(id="base:17",side="front",key="new", effective=800,
                         before=metrics.copy(),after=metrics.copy(),blockers=[])
        self.row = dict(quality="inspect-ready",glare="none-interfering",watermark="none-observed",
                        visualReview="passed",side="front",issues=[])
        self.decision = dict(status="pass",note="Checked the name and all four edges.",key="new")

    def test_new_output_revokes_old_decision_and_source_defects_block_approval(self):
        self.face["after"]["rim"][0]=4
        self.assertEqual(classify(self.face,self.row,self.decision)["status"], "pass")
        self.assertEqual(classify(self.face,self.row,{**self.decision,"key":"old"})["status"],"review")
        for issue in (dict(glare="interfering"),dict(watermark="present"),dict(issues=["stand-in-frame"])):
            self.assertEqual(classify(self.face,{**self.row,**issue},self.decision)["status"],"replace")
        self.face["effective"]=749
        self.assertEqual(classify(self.face,self.row,self.decision)["status"],"replace")

    def test_batch_import_does_not_accept_stale_or_partial_decisions(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            (path/"report.json").write_text(json.dumps({"faces":[self.face]}))
            with self.assertRaises(ValueError):
                import_decisions(path,{"base:17/front":self.decision,"base:17/back":self.decision})
            self.assertFalse((path/"decisions.json").exists())
            import_decisions(path,{"base:17/front":self.decision})
            self.assertEqual(json.loads((path/"decisions.json").read_text())["base:17/front"],self.decision)

    def test_crop_requires_safe_points_and_new_review(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            corners = path/"corners.json"
            corners.write_text("{}")
            (path/"report.json").write_text(json.dumps({"faces":[{**self.face,"sha":"scan"}]}))
            action = {**self.decision,"status":"crop","corners":[[700,0],[9960,10],[9900,9900],[20,9980]]}
            with self.assertRaises(ValueError):
                import_decisions(path,{"base:17/front":action},corners)
            action["corners"][0]=[80,95]
            import_decisions(path,{"base:17/front":action},corners)
            mark=json.loads(corners.read_text())["scan"]
            self.assertEqual(mark["corners"], action["corners"])
            self.assertEqual(classify({**self.face,"crop":mark},self.row,None)["status"],"review")


@unittest.skipUnless(cv2,"Install requirements-optional.txt to test the print renderer")
class OpticsTest(unittest.TestCase):
    def test_border_and_orientation(self):
        a=np.full((1400,1000,3),180,np.uint8)
        a[:6]=12
        a[:,:5]=33
        a[30:40]=15
        b,crop=opt.geometry(a,None)
        self.assertTrue(np.all(b[0]==180))
        self.assertTrue(np.any(b[:,:,0]==15))
        self.assertLessEqual(max(crop["trim"]),17)
        self.assertEqual(opt.sample(b.transpose(1,0,2),250).shape,(250,350,3))
        with self.assertRaises(ValueError):
            opt.geometry(a,{"corners":[[20,0],[100,0],[100,100],[0,100]],"reference":[100,100]})

    def test_common_scale_focus_hotspot_and_white_paper(self):
        a=np.full((700,500,3),44,np.uint8)
        a[::12,60:430]=165
        a[80:110,220:250]=255
        checks=opt.inspect(a)
        self.assertGreater(checks["hotspotPixels"],45)
        self.assertGreater(checks["acutance"],opt.inspect(cv2.GaussianBlur(a,(13,13),2))["acutance"])
        self.assertLess(int(opt.suppress_flare(a)[96,232,0]),255)
        a[:]=[186,180,169]
        a[350:354]=8
        corrected=opt.balance(a,True,False)
        self.assertLess(np.ptp(corrected[320,40]),3)
        self.assertLess(int(corrected[351,40,0]),20)

    def test_wrong_same_size_webp_is_rebuilt_and_source_hash_is_checked(self):
        script=Path(__file__).resolve().parents[2]/"scripts/build-gallery-previews.py"
        spec=importlib.util.spec_from_file_location("press",script)
        press=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(press)
        with tempfile.TemporaryDirectory() as tmp, patch.object(press,"ROOT",Path(tmp)), patch.object(press,"OUTPUT",Path(tmp)/"prints"):
            src=Path(tmp)/"static/test.png"
            src.parent.mkdir()
            Image.new("RGB",(800,1120),"navy").save(src)
            sha=sha256(src.read_bytes()).hexdigest()
            row=dict(display=dict(url="/test.png",sha256=sha,width=800,height=1120),
                     side="front",id="base:1",glare="none-interfering",issues=[],shortEdge=800,
                     name="Test",sourcePage="")
            opts=SimpleNamespace(force=False,verify=True)
            face,_=press.process(row,{}, {},opts)
            cache={sha:face}
            self.assertFalse(press.process(row,{},cache,opts)[1])
            tile=press.OUTPUT/"tile"/(face["key"]+".webp")
            Image.new("RGB",(250,350),"red").save(tile)
            self.assertTrue(press.process(row,{},cache,opts)[1])
            self.assertEqual(sha256(tile.read_bytes()).hexdigest(),face["outputs"]["tile"])
            src.write_bytes(b"wrong source")
            with self.assertRaises(ValueError):
                press.process(row,{},cache,opts)
