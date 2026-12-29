"""Opt-in gateway/OpenAI-compatible adapters; credentials are environment-only."""
from __future__ import annotations

import base64
import http.client
import json
import os
import socket
import ssl
import sqlite3
from dataclasses import dataclass
from urllib.parse import urlsplit

from .security import PipelineError, canonical, checked_url, digest
from .storage import now, atomic_write
from .media import editable_mask, image_info, independent_mask, protected_composite, rgba


VISION_MODELS = {"vision": "gpt-6.1-terra", "verifier": "gpt-6.2-sol"}
REPAIR_INSTRUCTIONS = (
    "Repair only the masked glare, dust or damaged substrate using visible detail in this same physical "
    "card scan. Preserve player faces, lettering, statistics, autographs, logos, serial numbers and "
    "watermarks. Leave unverifiable detail as photographed. Do not synthesize a replacement card."
)


@dataclass(frozen=True)
class Adapter:
    role: str
    endpoint: str
    provider: str
    model: str
    key: str
    allowed_hosts: tuple[str, ...]
    protocol: str = "gateway"
    json_mode: str = "json_schema"

    @classmethod
    def from_env(cls, role: str):
        prefix = "CARDLAB_" + role.upper() + "_"
        protocol = os.environ.get(prefix + "PROTOCOL", "gateway").strip()
        provider = os.environ.get(prefix + "PROVIDER", "").strip()
        default_model = VISION_MODELS.get(role, "") if provider == "openai" and protocol == "openai-compatible" else ""
        values = [os.environ.get(prefix + name, default_model if name == "MODEL" else "").strip()
                  for name in ("ENDPOINT", "PROVIDER", "MODEL", "API_KEY", "ALLOWED_HOSTS")]
        if not all(values):
            raise PipelineError(f"{role} adapter is not configured; item quarantined")
        json_mode = os.environ.get(prefix + "JSON_MODE", "json_schema").strip()
        if protocol not in ("gateway", "openai-compatible") or json_mode not in ("json_schema", "json_object"):
            raise PipelineError("Adapter protocol or JSON mode is unsupported")
        return cls(role, *values[:4], tuple(host.strip().lower() for host in values[4].split(",") if host.strip()), protocol, json_mode)

    @property
    def identity(self):
        return {"role": self.role, "provider": self.provider, "model": self.model, "protocol": self.protocol, "jsonMode": self.json_mode, "endpointHash": digest(self.endpoint.encode())}

    def request(self, payload: dict) -> dict:
        if self.protocol == "openai-compatible":
            from .openai_adapter import request
            return request(self, payload)
        if self.protocol != "gateway":
            raise PipelineError("Adapter protocol is unsupported")
        host, port, addresses = checked_url(self.endpoint, {"allowedHosts": list(self.allowed_hosts)})
        connection = http.client.HTTPSConnection(host, port, timeout=45, context=ssl.create_default_context())
        connection._create_connection = lambda address, timeout=None, source_address=None: socket.create_connection((addresses[0], port), timeout, source_address)
        parsed = urlsplit(self.endpoint)
        try:
            connection.request("POST", (parsed.path or "/") + ("?" + parsed.query if parsed.query else ""), body=canonical({**payload, "model": self.model}), headers={"Content-Type": "application/json", "Authorization": "Bearer " + self.key})
            response = connection.getresponse()
            # Never follow credential-bearing redirects, log bodies, or echo endpoint queries.
            if response.status != 200:
                raise PipelineError(f"{self.role} adapter failed (HTTP {response.status})")
            body = response.read(28_000_001)
            if len(body) > 28_000_000:
                raise PipelineError(f"{self.role} response exceeds limit")
            from .openai_adapter import strict_json
            result = strict_json(body)
            if not isinstance(result, dict):
                raise ValueError("expected object")
            return result
        except (OSError, ValueError, http.client.HTTPException) as exc:
            raise PipelineError(f"{self.role} adapter returned an invalid response or network failure") from exc
        finally:
            connection.close()


IDENTITY_FIELDS = ("cardId", "name", "number", "language", "materialId")


def cached_request(store, adapter, payload):
    key = digest(canonical({"adapter": adapter.identity, "request": payload}))
    row = store.db.execute("SELECT result_json FROM ai_cache WHERE cache_key=?", (key,)).fetchone()
    if row:
        return json.loads(row["result_json"])
    if isinstance(adapter, Adapter):
        # Charge each distinct call, including every independent verifier and retry.
        # Keep pipeline replies outside the namespace readable by the paired studio.
        from .jobs import prepaid_queue
        try:
            result = prepaid_queue(os.environ, "AI").request("pipeline/" + key, lambda: adapter.request(payload))
        except (PermissionError, sqlite3.Error, OSError) as exc:
            raise PipelineError("AI disabled: verify the prepaid hard cap, available requests and pending charges") from exc
    else:
        # Explicitly injected in-process adapters, e.g. the offline review fixture.
        result = adapter.request(payload)
    store.db.execute("INSERT OR IGNORE INTO ai_cache(cache_key,result_json,created_at) VALUES (?,?,?)", (key, canonical(result).decode(), now()))
    store.db.commit()
    return result


def verify_identity(expected, response, role):
    if response.get("approved") is not True or not isinstance(response.get("identity"), dict):
        raise PipelineError(f"{role} did not approve source identity")
    for field in IDENTITY_FIELDS:
        if not expected.get(field) or response["identity"].get(field) != expected[field]:
            raise PipelineError(f"{role} identity mismatch; source verification failed")
    if "ocr" in response:
        for field in ("name", "number", "language"):
            actual = response["ocr"].get(field) if isinstance(response["ocr"], dict) else None
            if not isinstance(actual, str) or " ".join(actual.split()).casefold() != " ".join(expected[field].split()).casefold():
                raise PipelineError(f"{role} OCR did not confirm source {field}")


def independent(first, second):
    if (first.identity.get("provider"), first.identity.get("model")) == (second.identity.get("provider"), second.identity.get("model")):
        raise PipelineError("Verifier must use an independent model or provider")


def analyze(store, image_bytes, expected, vision=None, verifier=None, *, back_bytes=None):
    vision = vision or Adapter.from_env("vision")
    verifier = verifier or Adapter.from_env("verifier")
    independent(vision, verifier)
    payload = {"task": "identify", "imageBase64": base64.b64encode(image_bytes).decode(), "expectedIdentity": expected}
    if back_bytes:
        payload["backImageBase64"] = base64.b64encode(back_bytes).decode()
    first = cached_request(store, vision, payload)
    verify_identity(expected, first, "Vision")
    # Independent request sees the source, not the first model's verdict/explanation.
    second = cached_request(store, verifier, {**payload, "task": "verify-identity"})
    verify_identity(expected, second, "Independent verifier")
    return {"vision": vision.identity, "verifier": verifier.identity, "identityConfirmed": True}


def generate(store, image_bytes, expected, kind, generator=None, verifier=None, edit_mask=None):
    restoration = kind == "restoration"
    if restoration:
        kind = "derivedVisual"
    if kind not in ("texture", "mask", "derivedVisual"):
        raise PipelineError("Generation is restricted to texture, mask, or derivedVisual")
    if kind == "derivedVisual":
        if edit_mask is None:
            raise PipelineError("derivedVisual requires an explicit immutable editable mask; full-card redraw is forbidden")
        editable_mask(edit_mask, rgba(image_bytes).size)
    generator = generator or Adapter.from_env("generation")
    verifier = verifier or Adapter.from_env("verifier")
    independent(generator, verifier)
    original_hash = digest(image_bytes)
    corrections = ""
    for attempt in range(3):  # Initial request plus at most two bounded edits.
        request = {
            "task": "generate-derived", "kind": kind,
            "originalBase64": base64.b64encode(image_bytes).decode(),
            "originalSha256": original_hash, "expectedIdentity": expected,
            "constraints": "Only change the requested visual layer. Preserve all source identity, typography, numbering, and artwork. Never fabricate a real scan.",
            "editAttempt": attempt, "correction": corrections,
        }
        if edit_mask is not None:
            request["editableMaskBase64"] = base64.b64encode(edit_mask).decode()
        if restoration:
            request["operation"] = "restore-scan"
            request["constraints"] = REPAIR_INSTRUCTIONS
        response = cached_request(store, generator, request)
        try:
            generated = base64.b64decode(response.get("imageBase64", ""), validate=True)
        except (ValueError, TypeError) as exc:
            raise PipelineError("Generation returned invalid image bytes") from exc
        if not generated or len(generated) > 20_000_000:
            raise PipelineError("Generation returned empty or oversized image")
        candidate_info = image_info(generated)
        protection = {}
        if kind == "derivedVisual":
            # Preserve the unmodified provider result for local review only. A verifier
            # must never be asked to accept a stretched or silently cropped scan.
            raw_hash = digest(generated)
            raw_file = f"{raw_hash}.{candidate_info['format']}"
            atomic_write(store.root / "candidates" / raw_file, generated)
            w, h = rgba(image_bytes).size
            cw, ch = candidate_info["width"], candidate_info["height"]
            if cw < w or ch < h or abs(cw * h / (ch * w) - 1) > .02:
                raise PipelineError(f"Repair resolution or registration mismatch; local candidate {raw_file}")
            generated, protection = protected_composite(image_bytes, generated, edit_mask)
            protection.update(candidateSha256=raw_hash, candidateFile=raw_file,
                              candidateSize=[cw,ch], referenceSize=[w,h], crop=[0,0,cw,ch],
                              requiresHumanReview=True)
        elif kind == "mask":
            generated = independent_mask(generated, rgba(image_bytes).size)
        verdict = cached_request(store, verifier, {
            "task": "verify-derived", "kind": kind,
            "originalBase64": base64.b64encode(image_bytes).decode(),
            "candidateBase64": base64.b64encode(generated).decode(),
            "expectedIdentity": expected,
            **({"operation": "restore-scan", "constraints": REPAIR_INSTRUCTIONS} if restoration else {}),
        })
        try:
            verify_identity(expected, verdict, "Derived image verifier")
            if verdict.get("preservesOriginal") is not True or verdict.get("kind") != kind:
                raise PipelineError("Derived image did not preserve the requested source layer")
            return generated, {"kind": "derived-visual", "layer": kind, "independentLayer": kind in ("texture", "mask"), "derivedFromSha256": original_hash, "generator": generator.identity, "verifier": verifier.identity, "edits": attempt, **({"operation": "restore-scan"} if restoration else {}), **protection}
        except PipelineError:
            corrections = "Preserve the original identity and requested visual layer; independent verification failed."
    raise PipelineError("Derived image failed verification after the initial attempt and two edits")
