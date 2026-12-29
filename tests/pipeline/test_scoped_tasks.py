"""Offline-only checks for the paired bridge and the official review budget."""
import base64
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from PIL import Image

from pipeline import ai
from pipeline.assets import prepare
from pipeline.bridge import handle
from pipeline.jobs import prepaid_queue, unpack, package
from pipeline.media import png_bytes
from pipeline.security import PipelineError, digest
from pipeline.storage import Store


def allowance(channel, limit=2):
    return {f'CARDLAB_{channel}_PREPAID_ONLY': 'confirmed-no-overage',
            f'CARDLAB_{channel}_ALLOWANCE': 'same-account',
            f'CARDLAB_{channel}_MAX_REQUESTS': str(limit)}


def scoped(channel='api', edition='', editable=None):
    image = png_bytes(Image.new('RGB', (140, 100), 'black'))
    input_data = 'data:image/png;base64,' + base64.b64encode(image).decode()
    policy = dict(scope='admin' if edition else 'player', edition=edition, editable=editable,
                  width=140, height=100, channel=channel)
    spec = ['draft', 2, 'back', digest(input_data.encode()), '保留边缘', 1400, 1000, channel == 'api']
    signed = json.dumps(spec + list(policy.values()), ensure_ascii=False, separators=(',', ':'))
    return dict(format='CardLab.task/1', project=spec[0], revision=2, layer=spec[2],
                base=spec[3], prompt=spec[4], width=1400, height=1000, allowExternal=spec[7],
                policy=policy, input=input_data, jobId=digest((signed + '\n' + input_data).encode()))


class ScopedTasks(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'quota.db'

    def test_legacy_local_and_edition_grants_cannot_call_cloud(self):
        queue = prepaid_queue(allowance('STUDIO'), 'STUDIO', self.path)
        with patch('pipeline.bridge.generate') as generate:
            legacy = scoped()
            del legacy['policy']
            for invalid in (legacy, scoped('local'), scoped(edition='base:251', editable=[1,1,20,20])):
                with self.assertRaises(PermissionError):
                    handle(queue, None, '/jobs', invalid)
            generate.assert_not_called()
        self.assertEqual(queue.status()['remaining'], 2)
        self.assertEqual(handle(None, None, '/status', {})['remaining'], 0)
        with self.assertRaises(ValueError):
            handle(queue, None, '/status', {'jobId': 'pipeline/private'})

    def test_bound_local_region_and_resolution(self):
        job = scoped('local', 'base:251', [10, 20, 40, 80])
        raw = unpack(job)
        self.assertEqual(package(job, raw)['width'], 140)
        with self.assertRaises(ValueError):
            package(job, png_bytes(Image.new('RGB', (70, 50))))
        with self.assertRaises(ValueError):
            package(job, png_bytes(Image.new('RGB', (200, 140))))
        for field, value in [('editable',[10,20,40,90]), ('edition','base:252')]:
            with self.assertRaises(ValueError):
                unpack({**job, 'policy': {**job['policy'],field:value}})
        for region in (None,[0,0,100,100],[50,30,49,40]):
            with self.assertRaises(ValueError):
                unpack(scoped('local','base:251', region))

    def test_known_size_mismatch_never_reserves_or_sends(self):
        queue = prepaid_queue(allowance('STUDIO'), 'STUDIO', self.path)
        job = scoped(editable=[20,30,50,75])
        with patch('pipeline.bridge.generate', return_value={'ok': True}) as send:
            with self.assertRaises(ValueError):
                handle(queue, SimpleNamespace(size='1024x1536'), '/jobs', job)
            self.assertEqual(queue.status()['remaining'],2)
            send.assert_not_called()
            for _ in range(2):
                self.assertTrue(handle(queue, SimpleNamespace(size='1000x1400'), '/jobs', job)['ok'])
            send.assert_called_once()
            self.assertEqual(queue.status()['remaining'],1)

    def test_independent_verifier_does_not_publish_a_repaired_card(self):
        store = Mock()
        store.latest_records.return_value = [{'id': 1, 'review_status': 'new'}]
        record = {'aiReviewed': True, 'derived': {'layer':'derivedVisual'}}
        with patch('pipeline.assets.prepare_record',return_value=record):
            result = prepare(store, Mock(), generate_kind='restoration')
        self.assertEqual((result['prepared'], result['approved']), (1, 0))
        self.assertIn('Human review', store.review.call_args.args[2])

    def test_prepaid_counter_is_shared_durable_and_fail_closed(self):
        for invalid in ({}, {**allowance('AI'), 'CARDLAB_AI_PREPAID_ONLY': 'yes'},
                        allowance('AI', 0), allowance('AI', 'unbounded')):
            with self.assertRaises(PermissionError):
                prepaid_queue(invalid, 'AI', self.path)
        first = prepaid_queue(allowance('AI'), 'AI', self.path)
        self.assertEqual(first.request('pipeline/check', lambda: {'approved': True}), {'approved':True})
        second = prepaid_queue(allowance('STUDIO', 400), 'STUDIO', self.path)
        self.assertEqual(second.status()['remaining'], 1)
        with self.assertRaises(TimeoutError):
            second.run(scoped(), Mock(side_effect=TimeoutError))
        blocked = Mock()
        with self.assertRaises(PermissionError):
            first.request('pipeline/another', blocked)
        blocked.assert_not_called()
        self.assertTrue(first.status()['paused'])

    def test_pipeline_gates_real_adapter_before_transport_and_counts_cache_misses_only(self):
        store = Store(self.path.parent / 'pipeline')
        self.addCleanup(store.db.close)
        adapter = ai.Adapter('vision','https://example.invalid','test','model','stub',('example.invalid',))
        with patch.object(ai.Adapter,'request',return_value={'approved':True}) as send:
            with patch.dict('os.environ',{},clear=True):
                with self.assertRaises(PipelineError):
                    ai.cached_request(store,adapter,{'task':'identify'})
                send.assert_not_called()
            queue = prepaid_queue(allowance('AI', 1),'AI',self.path)
            with patch('pipeline.jobs.prepaid_queue',return_value=queue):
                for _ in range(2):
                    self.assertTrue(ai.cached_request(store,adapter,{'task':'identify'})['approved'])
                with self.assertRaises(PipelineError):
                    ai.cached_request(store,adapter,{'task':'verify'})
            send.assert_called_once()
