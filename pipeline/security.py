"""Source permission checks and a DNS-pinned, redirect-checked HTTP reader."""
from __future__ import annotations

import hashlib
import http.client
import ipaddress
import json
import socket
import ssl
from pathlib import Path
from urllib.parse import urljoin, urlsplit


class PipelineError(Exception):
    """A safe, operator-visible failure; never include credentials or response bodies."""


def canonical(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False) + "\n").encode("utf-8")


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"), parse_constant=lambda _: (_ for _ in ()).throw(ValueError("nonfinite JSON")))
    except (OSError, ValueError) as exc:
        raise PipelineError(f"Cannot read valid JSON: {path.name}") from exc


class SourceRegistry:
    def __init__(self, path: Path):
        self.path = path
        self.document = read_json(path)
        if not isinstance(self.document, dict) or self.document.get("schemaVersion") != 1 or not isinstance(self.document.get("sources"), list):
            raise PipelineError("Source registry must have schemaVersion 1 and sources array")
        self.sources = {}
        for source in self.document["sources"]:
            if not isinstance(source, dict) or not isinstance(source.get("id"), str) or not source["id"].strip() or source["id"] in self.sources:
                raise PipelineError("Source registry contains invalid or duplicate IDs")
            self.sources[source["id"]] = source

    def get(self, source_id: str) -> dict:
        source = self.sources.get(source_id)
        if not source:
            raise PipelineError("Source is not registered")
        if source.get("enabled") is not True or source.get("permissionStatus") != "approved":
            raise PipelineError("Source is disabled or permission is not approved")
        if source.get("rightsCleared") is not True or source.get("usageBasis") not in ("permission", "license", "original") or not source.get("permissionReference", "").strip():
            raise PipelineError("Source requires a recorded usage basis and rights clearance")
        return source

    def local(self, source_id: str) -> dict:
        source = self.get(source_id)
        if source.get("allowLocal") is not True:
            raise PipelineError("Source does not permit local imports")
        return source


def local_bundle_path(base: Path, value: str, source: dict) -> Path:
    """A permitted bundle cannot read unrelated operator files or symlink targets."""
    if not isinstance(value, str) or not value.strip():
        raise PipelineError("Local source path must be a nonempty string")
    base = base.resolve()
    candidate = (base / value).resolve()
    roots = [base]
    configured = source.get("allowLocalRoots", [])
    if not isinstance(configured, list):
        raise PipelineError("allowLocalRoots must be an explicit list of absolute paths")
    for configured_root in configured:
        if not isinstance(configured_root, str) or not Path(configured_root).is_absolute():
            raise PipelineError("allowLocalRoots entries must be absolute paths")
        roots.append(Path(configured_root).resolve())
    if not any(candidate.is_relative_to(root) for root in roots):
        raise PipelineError("Local image/evidence path escapes its import bundle or explicit allowed roots")
    if not candidate.is_file():
        raise PipelineError("Local image/evidence file does not exist")
    return candidate


def permitted_provenance_url(url: str, source: dict) -> bool:
    """Check a traceable URL against its permission grant without requiring DNS."""
    try:
        parsed = urlsplit(url)
        host = (parsed.hostname or "").rstrip(".").lower()
        return parsed.scheme == "https" and bool(host) and not parsed.username and not parsed.password and not parsed.fragment and parsed.port in (None, 443) and host in source.get("allowedHosts", [])
    except (ValueError, TypeError):
        return False


def checked_url(url: str, source: dict) -> tuple[str, int, list[str]]:
    try:
        parsed = urlsplit(url)
        host = (parsed.hostname or "").rstrip(".").lower().encode("idna").decode("ascii")
        port = parsed.port or 443
    except (ValueError, UnicodeError) as exc:
        raise PipelineError("Invalid source URL") from exc
    if parsed.scheme != "https" or not host or parsed.username or parsed.password or port != 443 or parsed.fragment:
        raise PipelineError("Source URL must be credential-free HTTPS on port 443")
    if any(label in ("topps", "tcdb", "tradingcarddb") for label in host.split(".")):
        raise PipelineError("Automatic crawling of Topps/TCDB is blocked; use a separately permitted local import")
    allowed = source.get("allowedHosts", [])
    if not isinstance(allowed, list) or host not in allowed:
        raise PipelineError("Source host is outside the explicit allowlist")
    try:
        addresses = sorted({entry[4][0] for entry in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)})
        if not addresses or any(not ipaddress.ip_address(address).is_global for address in addresses):
            raise PipelineError("Private, loopback, link-local and reserved source addresses are blocked")
    except (socket.gaierror, ValueError) as exc:
        raise PipelineError("Source DNS could not be safely resolved") from exc
    return host, port, addresses


def fetch_bytes(url: str, source: dict, max_bytes: int = 20_000_000) -> bytes:
    """No proxies, DNS rebinding, cookies, ambient auth, or unchecked redirects."""
    current = url
    for _ in range(4):
        host, port, addresses = checked_url(current, source)
        connection = http.client.HTTPSConnection(host, port, timeout=30, context=ssl.create_default_context())
        # HTTP Host and TLS SNI remain the approved host; the TCP destination is pinned.
        connection._create_connection = lambda address, timeout=None, source_address=None: socket.create_connection((addresses[0], port), timeout, source_address)
        parsed = urlsplit(current)
        try:
            connection.request("GET", (parsed.path or "/") + ("?" + parsed.query if parsed.query else ""), headers={"User-Agent": "CardLabPermittedImporter/1.0", "Accept": "application/json,text/csv,image/*"})
            response = connection.getresponse()
            if response.status in (301, 302, 303, 307, 308):
                location = response.getheader("Location")
                if not location:
                    raise PipelineError("Source redirect has no destination")
                current = urljoin(current, location)
                continue
            if response.status != 200:
                raise PipelineError(f"Source request failed (HTTP {response.status}); no bypass or retry attempted")
            content = response.read(max_bytes + 1)
            if len(content) > max_bytes:
                raise PipelineError("Source response exceeds the size limit")
            return content
        except (OSError, http.client.HTTPException) as exc:
            raise PipelineError("Source network request failed") from exc
        finally:
            connection.close()
    raise PipelineError("Source redirect limit exceeded")
