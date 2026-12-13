"""Content-addressed immutable originals and append-only SQLite provenance."""
from __future__ import annotations

import contextlib
import json
import os
import sqlite3
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from .security import PipelineError, canonical, digest


def now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=".cardlab-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        with contextlib.suppress(FileNotFoundError):
            Path(temporary).unlink()


class Store:
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.root / "pipeline.sqlite3")
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript("""
        CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS ingests(id INTEGER PRIMARY KEY, source_id TEXT NOT NULL, input_sha256 TEXT NOT NULL, source_snapshot TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS records(id INTEGER PRIMARY KEY, ingest_id INTEGER NOT NULL REFERENCES ingests(id), ordinal INTEGER NOT NULL, payload TEXT NOT NULL, original_sha256 TEXT, source_url TEXT, UNIQUE(ingest_id,ordinal));
        CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY, record_id INTEGER NOT NULL REFERENCES records(id), status TEXT NOT NULL CHECK(status IN ('prepared','quarantine','approved','rejected')), detail TEXT NOT NULL, prepared_json TEXT, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS ai_cache(cache_key TEXT PRIMARY KEY, result_json TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, action TEXT NOT NULL, details TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS releases(version TEXT PRIMARY KEY, dataset_sha256 TEXT NOT NULL, mode TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS evidence_imports(id INTEGER PRIMARY KEY, source_id TEXT NOT NULL, source_snapshot TEXT NOT NULL, document_sha256 TEXT NOT NULL, source_url TEXT NOT NULL, claim_sha256 TEXT NOT NULL, claim_json TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS evidence_reviews(id INTEGER PRIMARY KEY, evidence_import_id INTEGER NOT NULL REFERENCES evidence_imports(id), status TEXT NOT NULL CHECK(status IN ('approved','rejected')), reviewer TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL);
        INSERT OR IGNORE INTO schema_migrations(version,applied_at) VALUES (1,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        INSERT OR IGNORE INTO schema_migrations(version,applied_at) VALUES (2,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        """)
        # History is append-only. DB files remain ordinary operator-owned local files.
        for table in ("ingests", "records", "reviews", "audit", "releases", "schema_migrations", "evidence_imports", "evidence_reviews"):
            for operation in ("UPDATE", "DELETE"):
                self.db.execute(f"CREATE TRIGGER IF NOT EXISTS immutable_{table}_{operation.lower()} BEFORE {operation} ON {table} BEGIN SELECT RAISE(ABORT,'append-only provenance'); END")
        self.db.commit()

    def close(self):
        self.db.close()

    def blob(self, data: bytes) -> str:
        sha = digest(data)
        path = self.root / "originals" / sha[:2] / sha
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists():
            if digest(path.read_bytes()) != sha:
                raise PipelineError("Immutable original failed hash verification")
        else:
            try:
                with path.open("xb") as stream:
                    stream.write(data)
            except FileExistsError:
                if digest(path.read_bytes()) != sha:
                    raise PipelineError("Immutable original failed hash verification")
        return sha

    def original(self, sha: str) -> bytes:
        if len(sha) != 64 or any(c not in "0123456789abcdef" for c in sha):
            raise PipelineError("Invalid original hash")
        try:
            data = (self.root / "originals" / sha[:2] / sha).read_bytes()
        except OSError as exc:
            raise PipelineError("Immutable original is missing") from exc
        if digest(data) != sha:
            raise PipelineError("Immutable original failed hash verification")
        return data

    def audit(self, action: str, details: dict) -> None:
        self.db.execute("INSERT INTO audit(action,details,created_at) VALUES (?,?,?)", (action, canonical(details).decode(), now()))
        self.db.commit()

    def review(self, record_id: int, status: str, detail: str, prepared: dict | None = None):
        self.db.execute("INSERT INTO reviews(record_id,status,detail,prepared_json,created_at) VALUES (?,?,?,?,?)", (record_id, status, detail, canonical(prepared).decode() if prepared is not None else None, now()))
        self.db.commit()

    def latest_records(self):
        return self.db.execute("""SELECT r.*,i.source_id,i.source_snapshot,
          v.status AS review_status,v.prepared_json,v.detail AS review_detail
          FROM records r JOIN ingests i ON i.id=r.ingest_id
          LEFT JOIN reviews v ON v.id=(SELECT max(v2.id) FROM reviews v2 WHERE v2.record_id=r.id)
          ORDER BY r.id""").fetchall()
