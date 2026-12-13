"""Direct API protocols, deterministic pixels and configured monthly runs (offline)."""
import base64
import io
import json
import unittest
from unittest.mock import Mock, patch

from PIL import Image

import test_pipeline as fixtures
from pipeline import ai
from pipeline.assets import prepare
from pipeline.core import build, ingest
from pipeline.media import png_bytes, verify_protected_pixels
from pipeline.monthly import run as monthly_run
from pipeline.openai_adapter import parse_vision
from pipeline.security import PipelineError, canonical, digest


class DirectProtocolTests(unittest.TestCase):
    def test_official_models_default_independently_and_can_be_overridden(self):
        settings = {f"CARDLAB_{role}_{key}": value for role in ("VISION", "VERIFIER") for key, value in
                    {"PROVIDER": "openai", "ENDPOINT": "https://api.openai.com/v1", "API_KEY": "fixture",
                     "ALLOWED_HOSTS": "api.openai.com", "PROTOCOL": "openai-compatible"}.items()}
        with patch.dict("os.environ", settings, clear=True):
            self.assertEqual(ai.Adapter.from_env("vision").model, "gpt-6.1-terra")
            self.assertEqual(ai.Adapter.from_env("verifier").model, "gpt-6.2-sol")
            with patch.dict("os.environ", {"CARDLAB_VERIFIER_MODEL": "custom"}):
                self.assertEqual(ai.Adapter.from_env("verifier").model, "custom")

    def setUp(self):
        self.adapter = ai.Adapter("vision", "https://api.example.org/v1", "openai", "gpt-6.1-terra", "test-secret", ("api.example.org",), "openai-compatible")
        self.ok = {"approved": True, "identity": fixtures.IDENTITY, "ocr": {key: fixtures.IDENTITY[key] for key in ("name", "number", "language")}}

    def response(self, value):
        return {"choices": [{"finish_reason": "stop", "message": {"content": json.dumps(value)}}]}

    def http(self, response):
        address = patch("pipeline.openai_adapter.checked_url", return_value=("api.example.org", 443, ["93.184.216.34"]))
        connection = patch("pipeline.openai_adapter.http.client.HTTPSConnection")
        checked, constructor = address.start(), connection.start()
        self.addCleanup(address.stop)
        self.addCleanup(connection.stop)
        constructor.return_value.getresponse.return_value.status = 200
        constructor.return_value.getresponse.return_value.read.return_value = canonical(response)
        return checked, constructor

    def test_multimodal_chat_request_schema_and_ocr_parse(self):
        checked, constructor = self.http(self.response(self.ok))
        result = self.adapter.request({"task": "identify", "expectedIdentity": fixtures.IDENTITY, "imageBase64": base64.b64encode(fixtures.PNG).decode()})
        self.assertEqual(result, self.ok)
        args, kwargs = constructor.return_value.request.call_args
        self.assertEqual(args[:2], ("POST", "/v1/chat/completions"))
        body = json.loads(kwargs["body"])
        self.assertEqual(body["model"], "gpt-6.1-terra")
        self.assertTrue(body["response_format"]["json_schema"]["strict"])
        self.assertTrue(body["messages"][0]["content"][1]["image_url"]["url"].startswith("data:image/png;base64,"))
        checked.assert_called_once_with("https://api.example.org/v1/chat/completions", {"allowedHosts": ["api.example.org"]})

    def test_json_object_compatibility_still_has_strict_local_parser(self):
        _, constructor = self.http(self.response(self.ok))
        adapter = ai.Adapter(**{**self.adapter.__dict__, "json_mode": "json_object"})
        adapter.request({"task": "identify", "expectedIdentity": fixtures.IDENTITY, "imageBase64": base64.b64encode(fixtures.PNG).decode()})
        body = json.loads(constructor.return_value.request.call_args.kwargs["body"])
        self.assertEqual(body["response_format"], {"type": "json_object"})

    def test_independent_review_can_read_the_printed_back_number(self):
        _, constructor = self.http(self.response(self.ok))
        verifier = ai.Adapter(**{**self.adapter.__dict__, "role": "verifier", "model": "gpt-6.2-sol"})
        data = base64.b64encode(fixtures.PNG).decode()
        verifier.request({"task": "verify-identity", "expectedIdentity": fixtures.IDENTITY,
                          "imageBase64": data, "backImageBase64": data})
        body = json.loads(constructor.return_value.request.call_args.kwargs["body"])
        self.assertEqual(body["model"], "gpt-6.2-sol")
        content = body["messages"][0]["content"]
        self.assertEqual([part["type"] for part in content], ["text", "image_url", "text", "image_url"])
        self.assertIn("Reverse", content[2]["text"])

    def test_reject_invalid_identity_and_malformed_vision_output(self):
        for content in ("```json\n{}\n```", '{"approved":true,"approved":false}', '{}'):
            response = self.response(self.ok)
            response["choices"][0]["message"]["content"] = content
            with self.assertRaises(PipelineError):
                parse_vision(response)
        incomplete = self.response(self.ok)
        incomplete["choices"][0]["finish_reason"] = "length"
        with self.assertRaises(PipelineError):
            parse_vision(incomplete)
        for malformed in ({"choices": [1]}, {"choices": [{"finish_reason": "stop", "message": None}]}, {"choices": None}):
            with self.assertRaises(PipelineError):
                parse_vision(malformed)
        with self.assertRaisesRegex(PipelineError, "OCR"):
            ai.verify_identity(fixtures.IDENTITY, {**self.ok, "ocr": {**self.ok["ocr"], "number": "wrong"}}, "Verifier")

    def test_texture_generation_and_multipart_edit_protocol(self):
        _, constructor = self.http({"data": [{"b64_json": base64.b64encode(fixtures.PNG).decode()}]})
        adapter = ai.Adapter(**{**self.adapter.__dict__, "role": "generation", "model": "gpt-image-2.5-sunburst"})
        request = {"task": "generate-derived", "kind": "texture", "originalBase64": base64.b64encode(fixtures.PNG).decode()}
        self.assertIn("imageBase64", adapter.request(request))
        args, kwargs = constructor.return_value.request.call_args
        self.assertEqual(args[1], "/v1/images/generations")
        self.assertNotIn("originalBase64", json.loads(kwargs["body"]))
        source = png_bytes(Image.new("RGB", (2, 1), "red"))
        mask = Image.new("L", (2, 1), 0)
        mask.putpixel((1, 0), 255)
        request.update(kind="derivedVisual", originalBase64=base64.b64encode(source).decode(), editableMaskBase64=base64.b64encode(png_bytes(mask)).decode())
        adapter.request(request)
        args, kwargs = constructor.return_value.request.call_args
        self.assertEqual(args[1], "/v1/images/edits")
        self.assertIn("multipart/form-data; boundary=", kwargs["headers"]["Content-Type"])
        self.assertIn(b'name="image"; filename="original.png"', kwargs["body"])
        self.assertIn(b'name="mask"; filename="editable-mask.png"', kwargs["body"])

    def test_redirects_urls_and_private_endpoint_never_bypass_transport(self):
        _, constructor = self.http({"data": [{"url": "https://unlisted.example.org/result.png"}]})
        adapter = ai.Adapter(**{**self.adapter.__dict__, "role": "generation", "model": "gpt-image-2.5-sunburst"})
        with self.assertRaisesRegex(PipelineError, "remote result URLs"):
            adapter.request({"task": "generate-derived", "kind": "texture"})
        constructor.return_value.getresponse.return_value.status = 302
        with self.assertRaisesRegex(PipelineError, "HTTP 302"):
            adapter.request({"task": "generate-derived", "kind": "texture"})
        with patch("pipeline.openai_adapter.checked_url", side_effect=PipelineError("Private source address blocked")):
            with self.assertRaisesRegex(PipelineError, "Private"):
                adapter.request({"task": "generate-derived", "kind": "texture"})
        self.assertEqual(constructor.call_count, 2)


class ConfiguredPipelineTests(unittest.TestCase):
    def setUp(self):
        self.case = fixtures.PipelineTests(methodName="runTest")
        self.case.setUp()
        self.addCleanup(self.case.doCleanups)

    def test_same_provider_different_models_independent_source_calls(self):
        ok = {"approved": True, "identity": fixtures.IDENTITY}
        first = fixtures.FakeAdapter("vision", [ok], provider="one-provider")
        second = fixtures.FakeAdapter("verifier", [ok], provider="one-provider")
        first.identity["model"], second.identity["model"] = "vision-model", "other-model"
        first.request, second.request = Mock(return_value=ok), Mock(return_value=ok)
        ai.analyze(self.case.store, fixtures.PNG, fixtures.IDENTITY, first, second)
        verified_payload = second.request.call_args.args[0]
        self.assertEqual(verified_payload["imageBase64"], base64.b64encode(fixtures.PNG).decode())
        self.assertNotIn("vision", verified_payload)
        self.assertNotIn("approved", verified_payload)

    def test_derived_visual_requires_mask_and_preserves_every_protected_pixel(self):
        source = png_bytes(Image.new("RGB", (2, 2), "red"))
        candidate = png_bytes(Image.new("RGB", (2, 2), "blue"))
        mask = Image.new("L", (2, 2), 0)
        mask.putpixel((1, 0), 255)
        mask.putpixel((1, 1), 255)
        mask_bytes = png_bytes(mask)
        generator = fixtures.FakeAdapter("generation", [{"imageBase64": base64.b64encode(candidate).decode()}])
        verifier = fixtures.FakeAdapter("verifier", [{"approved": True, "identity": fixtures.IDENTITY, "preservesOriginal": True, "kind": "derivedVisual"}])
        with patch("pipeline.ai.Adapter.from_env") as configuration:
            with self.assertRaisesRegex(PipelineError, "explicit immutable editable mask"):
                ai.generate(self.case.store, source, fixtures.IDENTITY, "derivedVisual")
            configuration.assert_not_called()
        result, metadata = ai.generate(self.case.store, source, fixtures.IDENTITY, "derivedVisual", generator, verifier, edit_mask=mask_bytes)
        self.assertEqual(verify_protected_pixels(source, result, mask_bytes), 2)
        self.assertTrue(metadata["deterministicComposite"])
        with Image.open(io.BytesIO(result)) as decoded:
            self.assertEqual(decoded.getpixel((0, 0)), (255, 0, 0, 255))
            self.assertEqual(decoded.getpixel((1, 0)), (0, 0, 255, 255))
        with self.assertRaises(PipelineError):
            ai.generate(self.case.store, source, fixtures.IDENTITY, "derivedVisual", generator, verifier, edit_mask=png_bytes(Image.new("L", (2, 2), 255)))
        generator.request = Mock(wraps=generator.request)
        verifier.request = Mock(wraps=verifier.request)
        repaired, metadata = ai.generate(self.case.store, source, fixtures.IDENTITY, "restoration", generator, verifier, edit_mask=mask_bytes)
        self.assertEqual(verify_protected_pixels(source, repaired, mask_bytes), 2)
        self.assertEqual(metadata["operation"], "restore-scan")
        for adapter in (generator, verifier):
            self.assertIn("autographs", adapter.request.call_args.args[0]["constraints"])

    def test_prepare_generation_without_mask_quarantines_before_api(self):
        ingest(self.case.store, self.case.registry, str(self.case.input), "licensed")
        with patch("pipeline.ai.analyze") as analyze:
            result = prepare(self.case.store, self.case.registry, generate_kind="derivedVisual")
        self.assertEqual(result["quarantine"], 1)
        analyze.assert_not_called()

    def test_independent_layers_cannot_replace_real_card_faces(self):
        ingest(self.case.store, self.case.registry, str(self.case.input), "licensed")
        with patch("pipeline.ai.analyze", return_value={"identityConfirmed": True}), patch("pipeline.ai.generate", return_value=(fixtures.PNG, {"kind": "derived-visual", "layer": "texture", "independentLayer": True, "derivedFromSha256": digest(fixtures.PNG)})):
            self.assertEqual(prepare(self.case.store, self.case.registry, generate_kind="texture")["approved"], 1)
        self.case.evidence_approved()
        value = fixtures.dataset()
        value["imageAssets"].append({**value["imageAssets"][0], "id": "image-1-derived", "kind": "derived-visual", "derivedFrom": "image-1"})
        value["cards"][0].update(imageAssetId="image-1-derived", imageKind="derived-visual")
        self.case.write_dataset(value)
        with self.assertRaises(PipelineError):
            build(self.case.store, self.case.registry, "unsafe-layer", self.case.catalog, self.case.rules)

    def test_monthly_incremental_publish_and_failure_keep_last_good(self):
        self.case.approved()
        config = self.case.root / "monthly.json"
        configuration = {"jobs": [{"source": "licensed", "input": "input.json"}], "evidence": [{"source": "licensed", "input": "evidence-bundle.json"}], "prepare": {"vision": True, "limit": 100}, "release": {"catalog": "catalog.json", "rules": "rules.json", "publish": True}}
        config.write_bytes(canonical(configuration))
        with patch("pipeline.ai.analyze") as analyze:
            first = monthly_run(self.case.store, self.case.registry, config)
            second = monthly_run(self.case.store, self.case.registry, config)
            analyze.assert_not_called()
        self.assertEqual(first["status"], "published")
        self.assertEqual(second["status"], "unchanged")
        current = self.case.store.root / "public/data/current.json"
        before = current.read_bytes()
        invalid = fixtures.dataset()
        invalid["coverage"]["cardsComplete"] = False
        self.case.write_dataset(invalid)
        with self.assertRaisesRegex(PipelineError, "Build blocked"):
            monthly_run(self.case.store, self.case.registry, config)
        self.assertEqual(current.read_bytes(), before)
        self.case.write_dataset(fixtures.dataset())
        self.case.input.write_bytes(canonical([{**fixtures.IDENTITY, "cardId": "new-card", "imageAssetId": "new-image", "sourceUrl": "https://assets.example.org/new", "imagePath": "scan.png"}]))
        with patch("pipeline.ai.analyze", side_effect=PipelineError("Vision adapter failed (HTTP 429)")):
            with self.assertRaisesRegex(PipelineError, "quarantined"):
                monthly_run(self.case.store, self.case.registry, config)
        self.assertEqual(current.read_bytes(), before)
        self.assertFalse((self.case.store.root / ".monthly-update.lock").exists())

    def test_monthly_dry_run_never_calls_ai_or_publishes(self):
        self.case.approved()
        config = self.case.root / "monthly.json"
        config.write_bytes(canonical({"jobs": [{"source": "licensed", "input": "input.json"}], "release": {"catalog": "catalog.json", "rules": "rules.json", "publish": True}}))
        with patch("pipeline.ai.analyze") as analyze:
            result = monthly_run(self.case.store, self.case.registry, config, dry_run=True)
            analyze.assert_not_called()
        self.assertEqual(result["status"], "dry-run")
        self.assertFalse((self.case.store.root / "public/data/current.json").exists())
