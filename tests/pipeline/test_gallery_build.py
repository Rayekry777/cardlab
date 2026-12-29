"""Local optical build tests. All input and output files live in per-test temporary roots."""
from contextlib import redirect_stdout
from hashlib import sha256
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from PIL import Image
from pipeline.print_review import import_decisions

try:
    import cv2
    import numpy as np
    from pipeline import gallery_build as gallery, ink_masks, print_optics as optics
except ImportError:
    cv2 = None


@unittest.skipUnless(cv2, "Install requirements-optional.txt for the local image compiler")
class RegisteredGeometry(unittest.TestCase):
    def test_second_pass_uses_original_once_and_replays_the_same_mask_crop(self):
        plane = np.zeros((1400, 1000), dtype=np.uint8)
        plane[:, 500:] = 255
        rgb = np.repeat(plane[:, :, None], 3, axis=2)
        with patch.object(optics, 'margins', side_effect=[[0, 6, 0, 9], [2, 0, 0, 3]]):
            result, mapping = optics.geometry(rgb, None)
        self.assertEqual(mapping, dict(trim=[7, 7, 4, 14], secondPass=True))
        self.assertTrue(np.array_equal(result, rgb[7:-4, 14:-7]))
        prepared = SimpleNamespace(source_size=(1000, 1400), crop=mapping)
        self.assertTrue(np.array_equal(ink_masks.registered(plane, prepared), result[:, :, 0]))

    def test_perspective_landscape_preserves_registered_edges(self):
        plane = np.zeros((500, 700), dtype=np.uint8)
        plane[160:340, 270:600] = 255
        rgb = np.repeat(plane[:, :, None], 3, axis=2)
        correction = dict(corners=[[2, 1], [99, 2], [96, 98], [3, 99]], reference=[100, 100])
        result, mapping = optics.geometry(rgb, correction)
        prepared = SimpleNamespace(source_size=(700, 500), crop=mapping)
        mask = ink_masks.registered(plane, prepared)
        self.assertTrue(np.array_equal(mask, result[:, :, 0]))
        self.assertGreater(mask.shape[1], mask.shape[0])
        refined = ink_masks.guided(mask, result)
        self.assertTrue(np.all(refined[mask == 0] == 0))
        self.assertTrue(np.all(refined[mask == 255] == 255))
        with self.assertRaisesRegex(ValueError, 'orientation'):
            ink_masks.registered(plane.T, prepared)

    def test_invalid_segmentation_cannot_become_a_valid_mask(self):
        with TemporaryDirectory() as tmp:
            photo = np.zeros((140, 100, 3), np.uint8)
            stub = SimpleNamespace(pixels=photo)
            model = SimpleNamespace(predict=lambda _: np.zeros((320, 320), np.uint8))
            status = ink_masks.render(stub, Path(tmp), 'invalid', model=model)
            self.assertEqual(status['reason'], 'segmentation-coverage')
            self.assertNotIn('hash', status)
            self.assertFalse(list(Path(tmp).iterdir()))


@unittest.skipUnless(cv2, "Install requirements-optional.txt for the local image compiler")
class GalleryBuild(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.active = self.root/gallery.LOCAL
        self.active.mkdir(parents=True)
        self.stage = self.root/'var/cardlab/renders'
        self.opts = SimpleNamespace(pilot=True, ids=None, publish=False, force=False, strict=False,
                                    verify=True, weights=None, workers=1)
        # A physical dependency of a simulated pilot, without a corresponding simulated file.
        gallery.write(self.root/'scripts/art-pilot.json', [{'id':'gold:1'}])
        gallery.write(self.root/'var/cardlab/audit/current.json', dict(rows=[
            dict(key='gold:1/front', origin='base:1')]))
        photo = Image.new('RGB', (300, 420), color='navy')
        photo.paste('white', (0, 0, 150, 420))
        path = self.active/'source.png'
        photo.save(path)
        self.sha = sha256(path.read_bytes()).hexdigest()
        self.scan = self.active/(self.sha+'.png')
        path.replace(self.scan)
        self.legacy = self.active/'masks'/(self.sha+'.png')
        self.legacy.parent.mkdir()
        self.make_mask(75)
        row = dict(id='base:1', side='front', publicDisplay=False, shortEdge=300,
                   name='Sample', sourcePage='local', quality='inspect-ready', issues=[],
                   glare='none-interfering', watermark='none-observed', visualReview='passed',
                   display=dict(width=300, height=420, sha256=self.sha,
                                url='/previews/nba-local/'+self.scan.name))
        gallery.write(self.root/'docs/nba-art-quality.json', dict(sides=[row]))

    def make_mask(self, width):
        mask = Image.new('RGBA', (150, 210), (255, 255, 255, 0))
        mask.paste((255, 255, 255, 255), (0, 0, width, 210))
        mask.save(self.legacy)

    def run_build(self):
        with redirect_stdout(StringIO()):
            return gallery.build(self.root, self.opts)[0]

    def test_stage_cache_mask_recovery_and_crop_invalidation(self):
        result = self.run_build()
        self.assertFalse((self.active/'render-index.json').exists())
        self.assertFalse((self.active/'masters').exists())
        self.assertFalse((self.root/'var/qa/press').exists())
        self.assertEqual(len({result[k]['geometry'] for k in ('print','mask','master')}), 1)
        self.assertEqual(result['mask']['width'], 1000)
        self.assertEqual(result['mask']['height'], 1400)
        self.assertEqual(result['mask']['inputPixels'], [150,210])
        self.assertLess(result['master']['sourcePixels'], 300)
        with patch.object(optics, 'prepare', side_effect=AssertionError('Cache not reused')):
            self.assertEqual(self.run_build()['mask'], result['mask'])
        output = self.stage/'masks'/(result['mask']['hash']+'.png')
        output.write_bytes(b'bad mask')
        self.assertEqual(self.run_build()['mask'], result['mask'])
        self.assertEqual(sha256(output.read_bytes()).hexdigest(), result['mask']['hash'])
        self.make_mask(45)
        next_mask = self.run_build()
        self.assertNotEqual(next_mask['mask']['hash'], result['mask']['hash'])
        self.assertEqual(next_mask['print']['key'], result['print']['key'])
        gallery.write(self.root/'scripts/print-corners.json', {self.sha:dict(
            id='base:1', side='front', corners=[[1,2],[99,1],[98,99],[4,98]], reference=[100,100])})
        second = self.run_build()
        for k in ('print','mask','master'):
            self.assertNotEqual(second[k]['recipe'], next_mask[k]['recipe'])
            self.assertNotEqual(second[k]['geometry'], next_mask[k]['geometry'])
        self.assertEqual(len({second[k]['geometry'] for k in ('print','mask','master')}), 1)
        self.scan.write_bytes(b'wrong source')
        with self.assertRaisesRegex(ValueError, 'Source digest mismatch'):
            self.run_build()

    def test_strict_and_failed_promotion_leave_prior_generation_intact(self):
        unchanged = {'version':1, 'faces':{'other': {'face':'base:9/front'},
                                           'superseded': {'face':'base:1/front'}}}
        index = self.active/'render-index.json'
        gallery.write(index, unchanged)
        self.opts.publish = self.opts.strict = True
        with self.assertRaises(SystemExit):
            self.run_build()
        self.assertEqual(gallery.read(index), unchanged)
        self.opts.strict = False
        # Fail after staging one artifact, before the runtime pointer changes.
        with patch.object(gallery, 'copy_verified', side_effect=[None, OSError('disk full')]):
            with self.assertRaises(OSError):
                self.run_build()
        self.assertEqual(gallery.read(index), unchanged)
        self.assertFalse((self.active/'print/index.json').exists())
        save = gallery.atomic_write
        def fail_mirror(path, data):
            if path == self.active/'masters/index.json':
                raise OSError('mirror unavailable')
            save(path, data)
        with patch.object(gallery, 'atomic_write', fail_mirror):
            with self.assertRaisesRegex(OSError, 'mirror unavailable'):
                self.run_build()
        self.assertEqual(gallery.read(index), unchanged)
        self.assertFalse((self.active/'print/index.json').exists())
        self.assertFalse((self.stage/'activation/pending.json').exists())
        result = self.run_build()
        pointer = gallery.read(index)['faces']
        self.assertIn('other', pointer)
        self.assertNotIn('superseded', pointer)
        self.assertEqual(pointer[self.sha]['master'], result['master']['hash'])
        self.assertEqual(pointer[self.sha]['mask'], result['mask']['hash'])
        self.assertEqual(pointer[self.sha]['print'], gallery.read(self.active/'print/index.json')[self.sha])
        self.assertEqual(gallery.read(self.active/'masters/index.json')[self.sha], result['master'])
        self.assertTrue(self.legacy.exists())
        self.assertTrue((self.active/'masks'/(pointer[self.sha]['mask']+'.png')).is_file())

    def test_staged_model_result_remains_usable_without_local_weights(self):
        matte = np.zeros((320, 320), np.uint8)
        matte[:, :160] = 255
        self.opts.weights = Path('fixture.onnx')
        model = SimpleNamespace(predict=lambda _: matte)
        with patch.object(ink_masks, 'Segmenter', return_value=model):
            result = self.run_build()
        self.assertEqual(result['mask']['origin'], 'u2netp')
        self.opts.weights = None
        with patch.object(optics, 'prepare', side_effect=AssertionError('Unexpected recompute')):
            self.assertEqual(self.run_build()['mask'], result['mask'])
        self.scan.write_bytes(b'replaced')
        with self.assertRaisesRegex(ValueError, 'Source digest mismatch'):
            gallery.publish(self.root, self.stage, [result], True)
        self.assertFalse((self.active/'render-index.json').exists())

    def test_legacy_commands_stage_only_and_never_authorize_all(self):
        for flags in ([], ['--verify'], ['--strict']):
            with patch.object(gallery.sys, 'argv', ['legacy', *flags]), patch.object(gallery, 'build') as call:
                gallery.main(legacy=True)
                self.assertFalse(call.call_args.args[1].publish)
        self.opts.pilot = False
        self.opts.publish = True
        for ids in (None, ['base:1']):
            self.opts.ids = ids
            with self.assertRaisesRegex(ValueError, 'approved batch'):
                self.run_build()

    def test_only_verified_batch_may_promote_without_recompiling(self):
        self.opts.pilot = False
        # The fixture exceeds the optical minimum and receives an exact print approval.
        with Image.open(self.scan) as src:
            src.resize((800,1120)).save(self.scan)
        self.sha = gallery.digest(self.scan)
        self.scan = self.scan.replace(self.active/(self.sha+'.png'))
        self.legacy = self.legacy.replace(self.legacy.parent/(self.sha+'.png'))
        path = self.root/'docs/nba-art-quality.json'
        audit = gallery.read(path)
        url = '/previews/nba-local/'+self.scan.name
        audit['sides'][0].update(shortEdge=800, display=dict(url=url, sha256=self.sha, width=800, height=1120))
        gallery.write(path, audit)
        gallery.write(self.root/'src/lib/data/nba-local-art.json', dict(cards=[dict(id='base:1',frontUrl=url)]))
        proof = self.run_build()['print']
        face = 'base:1/front'
        import_decisions(self.root/'var/qa/press',
                         {face:dict(key=proof['key'], status='pass', note='fixture')},
                         report_path=self.stage/'all/report.json')
        item = self.run_build()
        proof, master = item['print'], item['master']
        self.assertEqual(proof['status'], 'pass')
        receipt = self.root/'var/cardlab/audit/batch-A.json'
        staged_hash = gallery.digest(self.stage/'all/render-index.json')
        gallery.write(self.root/'var/qa/render-bundles/all.json', dict(
            scope='all', errors=[], counts=dict(verifiedFaces=1), stagedHash=staged_hash,
            details=[dict(sha=self.sha, face=face, geometry=proof['geometry'], crop=proof['crop'],
                          press='pass', masterSize=[master['width'],master['height']])]))
        self.opts.publish = True
        self.opts.batch = 'A'
        with patch.object(gallery.subprocess, 'run') as gate, patch.object(
                gallery, 'compile_face', side_effect=AssertionError('Recompiled batch')):
            gallery.write(receipt, dict(batch='A', ready=True, sources=[face], stagedHash='old'))
            with self.assertRaisesRegex(ValueError, 'stale batch'):
                self.run_build()
            gallery.write(receipt, dict(batch='A', ready=False, sources=[face], stagedHash=staged_hash))
            with self.assertRaisesRegex(ValueError, 'stale batch'):
                self.run_build()
            gallery.write(receipt, dict(batch='A', ready=True, sources=[face], stagedHash=staged_hash))
            self.make_mask(30)
            with self.assertRaisesRegex(ValueError, 'Mask source'):
                self.run_build()
            self.assertFalse((self.active/'render-index.json').exists())
            self.make_mask(75)
            self.opts.batch = ['A', 'B']
            # A valid A must not leak into the live index if B is missing
            # or a second group attempts to claim the same source.
            with self.assertRaisesRegex(ValueError, 'stale batch'):
                self.run_build()
            gallery.write(receipt.with_name('batch-B.json'),
                          dict(batch='B', ready=True, sources=[face], stagedHash=staged_hash))
            with self.assertRaisesRegex(ValueError, 'stale batch'):
                self.run_build()
            self.assertFalse((self.active/'render-index.json').exists())
            self.opts.batch = 'A'
            self.assertEqual(self.run_build()['master'], master)
            gate.assert_called_with(['node','scripts/batch-gate.mjs','A','--strict'],cwd=self.root,check=True)
        self.assertEqual(gallery.read(self.active/'render-index.json')['faces'][self.sha]['face'], face)
