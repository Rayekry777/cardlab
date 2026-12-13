# CardLab offline provenance database

浏览器数据库 `cardlab-v1` 使用 IndexedDB 结构版本 5。`table` 保存桌面卡包，`tableFaces` 保存卡位朝向，`openings` 和 `instances` 保存开包记录与单卡实例，`collection` 按版别汇总。`studio` 独立存放工程、私人发行和本机管理配置。开包入账与完整存档恢复均使用事务。

Implemented schema version: **2**, created by `pipeline/storage.py` in `Store.__init__`.
Default path: `var/cardlab/pipeline.sqlite3`. This is a local Python preparation
database, separate from browser collection storage. No online account database or
network business API is implemented. SQLite foreign keys and WAL mode are enabled.

| Table               | Columns                                                                                                                                                                                                                                 | Purpose                                                                                                                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema_migrations` | `version INTEGER PRIMARY KEY`, `applied_at TEXT NOT NULL`                                                                                                                                                                               | Applied local schema versions: v1 core provenance; v2 source evidence/rule binding.                                                                                                                                  |
| `ingests`           | `id INTEGER PRIMARY KEY`, `source_id TEXT NOT NULL`, `input_sha256 TEXT NOT NULL`, `source_snapshot TEXT NOT NULL`, `created_at TEXT NOT NULL`                                                                                          | Exact source registry snapshot, input content hash and ingest timestamp.                                                                                                                                             |
| `records`           | `id INTEGER PRIMARY KEY`, `ingest_id INTEGER NOT NULL REFERENCES ingests(id)`, `ordinal INTEGER NOT NULL`, `payload TEXT NOT NULL`, `original_sha256 TEXT NULL`, `source_url TEXT NULL`; `UNIQUE(ingest_id, ordinal)`                   | Original imported row JSON and optional image original hash; rows without images remain quarantined.                                                                                                                 |
| `reviews`           | `id INTEGER PRIMARY KEY`, `record_id INTEGER NOT NULL REFERENCES records(id)`, `status TEXT NOT NULL`, `detail TEXT NOT NULL`, `prepared_json TEXT NULL`, `created_at TEXT NOT NULL`                                                    | Append-only preparation, quarantine, independent AI approval and optional human review history. Status CHECK allows `prepared`, `quarantine`, `approved`, `rejected`. Latest ID per record determines current state. |
| `ai_cache`          | `cache_key TEXT PRIMARY KEY`, `result_json TEXT NOT NULL`, `created_at TEXT NOT NULL`                                                                                                                                                   | Private successful adapter response cache, keyed by content, expected identity, requested layer, model and endpoint hash. Credentials are excluded from cache keys.                                                  |
| `audit`             | `id INTEGER PRIMARY KEY`, `action TEXT NOT NULL`, `details TEXT NOT NULL`, `created_at TEXT NOT NULL`                                                                                                                                   | Ingest/review/build/publish/rollback/failure events with safe counts and identifiers.                                                                                                                                |
| `releases`          | `version TEXT PRIMARY KEY`, `dataset_sha256 TEXT NOT NULL`, `mode TEXT NOT NULL`, `created_at TEXT NOT NULL`                                                                                                                            | Immutable build identity. Publication verifies this record, release metadata, dataset bytes and every image hash.                                                                                                    |
| `evidence_imports`  | `id INTEGER PRIMARY KEY`, `source_id TEXT NOT NULL`, `source_snapshot TEXT NOT NULL`, `document_sha256 TEXT NOT NULL`, `source_url TEXT NOT NULL`, `claim_sha256 TEXT NOT NULL`, `claim_json TEXT NOT NULL`, `created_at TEXT NOT NULL` | Immutable permitted source document and exact evidence/product/packaging/full-rules claim. A URL or inline verified flag alone creates no approval.                                                                  |
| `evidence_reviews`  | `id INTEGER PRIMARY KEY`, `evidence_import_id INTEGER NOT NULL REFERENCES evidence_imports(id)`, `status TEXT NOT NULL`, `reviewer TEXT NOT NULL`, `detail TEXT NOT NULL`, `created_at TEXT NOT NULL`                                   | Append-only one-time source mapping approvals or rejections. Reviewer is explicit human mapping review or exact pinned registry mapping; latest ID applies. An AI self-report cannot approve official odds.          |

All tables except `ai_cache` reject SQL UPDATE and DELETE through append-only
triggers. They remain ordinary operator-owned local SQLite files; this is an audit
trail and accidental-mutation guard, not tamper-proof external attestation.
Timestamps are UTC ISO 8601 strings. JSON fields are private UTF-8 canonical JSON.
No API key, authentication header, raw provider error body, or provider endpoint
query is deliberately written to the audit table.

Binary originals are content addressed at `originals/<first-two-sha256>/<sha256>`.
Each read verifies SHA-256; existing originals are never overwritten. Input CSV/JSON
files are also preserved there. Processing outputs live in `prepared/`, with a
separate derivation record. Source originals are never used as writable work files.
Imported editable mask bytes are also content addressed; records retain their
trusted `_importedEditableMaskSha256`. A derived visual review includes the layer
type, immutable mask hash, deterministic-composite flag and protected pixel count.
Texture/mask layers cannot become card front/back scans. Publish repeats a
per-channel protected-pixel comparison against the original and that fixed mask.

`releases/<version>/` contains immutable `dataset.json`, `release.json`, binary
assets and private `snapshots/` of catalog, rules and actual source configurations.
Private evidence claims and original evidence documents are included with hashes;
build and publish bind every rule parameter to those registered exact mappings.
Only dataset and assets are copied into `public/data/releases/<version>/`.
`public/data/current.json` is switched using a flushed temporary file and
`os.replace` after release and public-copy verification. Rollback uses the same
checks and pointer switch. Frontend opening records keep their dataset snapshots.

`monthly/last-success.json` is private operational state with the successful input
fingerprint/version/hash. `monthly-update` reuses immutable ingests and approved
records, then publishes only after evidence, image and build checks pass. Failed
updates retain the current manifest. The SQLite schema remains version 2 because
these extra derivation and monthly fields use existing JSON/file storage.

Back up the database together with `originals/`, `prepared/` and `releases/` while
the writer is stopped, or use SQLite's backup API plus a consistent file snapshot.
Do not copy a live `.sqlite3` file alone while WAL writes are in progress.
