import base64
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from pipeline.jobs import Queue, generate, package, unpack
from pipeline.security import digest


def task(prompt='保留边缘', image='', consent=True):
    spec=['project', 2, 'background', digest(image.encode()), prompt, 1000, 1400, consent]
    payload=(json.dumps(spec, ensure_ascii=False, separators=(',', ':'))+'\n'+image).encode()
    return dict(format='CardLab.task/1', project='project', revision=2, layer='background',
                base=spec[3], prompt=prompt, width=1000, height=1400, input=image,
                jobId=digest(payload), allowExternal=consent)


class TestJobs(TestCase):
    def setUp(self):
        temp=TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path=Path(temp.name)/'jobs.db'
        self.q=Queue(self.path, 'prepaid', 1)

    def test_requires_consent_and_verified_capacity(self):
        call=Mock()
        with self.assertRaises(PermissionError):
            self.q.run(task(consent=False), call)
        with self.assertRaises(PermissionError):
            Queue(self.path,'',0).run(task(),call)
        call.assert_not_called()
        self.assertEqual(self.q.status()['remaining'], 1)

    def test_idempotent_across_restart(self):
        call=Mock(return_value={'ok':True})
        self.q.run(task(), call)
        new=Queue(self.path, 'prepaid', 1)
        self.assertEqual(new.run(task(),call),{'ok':True})
        with self.assertRaises(PermissionError):
            new.run(task('second'),call)
        call.assert_called_once()

    def test_uncertain_charge_stops_work(self):
        queue=Queue(self.path, 'monthly', 4)
        with self.assertRaises(TimeoutError):
            queue.run(task(), Mock(side_effect=TimeoutError))
        self.assertTrue(queue.status()['paused'])
        with self.assertRaises(PermissionError):
            queue.run(task('different'),Mock())

    def test_signature(self):
        with self.assertRaises(ValueError):
            unpack(dict(task(),prompt='changed'))
        self.assertIsNone(unpack(task()))

    @patch('pipeline.jobs.post')
    def test_offline_api_response(self, post):
        from io import BytesIO
        from PIL import Image
        buf=BytesIO()
        Image.new('RGB',(50,70)).save(buf,'PNG')
        data=base64.b64encode(buf.getvalue()).decode()
        post.return_value={'data':[{'b64_json':data}]}
        adapter=SimpleNamespace(model='demo',size='1024x1536',endpoint='https://example.invalid/v1')
        for ref in ('','data:image/png;base64,'+data):
            job=task(image=ref)
            self.assertEqual(generate(adapter,job,unpack(job)),package(job,buf.getvalue()))
            self.assertTrue(post.call_args.args[1].endswith('images/edits' if ref else 'images/generations'))
        with self.assertRaises(ValueError):
            package(dict(task(),width=1400),buf.getvalue())
