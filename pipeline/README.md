# CardLab offline data pipeline

See the [card artwork guide](../docs/CARD_ART_QUALITY.md) for the local gallery.
Preview and master commands now stage files only. An explicit pilot or reviewed
batch switches the active local render index.

The stdlib-first CLI ingests **permitted** CSV/JSON, retains immutable originals,
quarantines uncertain images, records independent AI review and optional human
spot-checks, builds versioned datasets and atomically switches a local manifest.
Python 3.11+ is required; verification uses Python 3.14. Pillow is required for
complete image decoding (`pip install -r requirements.txt`); absence quarantines
images. No database server or paid API is needed for report/ingest/build checks.

There is no licensed NBA dataset in this repository. `nba-candidate`, Topps and
TCDB are disabled. The demo is explicitly distinct from real data. Coverage flags
or a model response cannot bypass rights, packaging, probability or source checks.
No command deploys files or creates a remote service.

## Commands

Run from the repository root. Global flags precede the subcommand:

```powershell
python -m pipeline --help
python -m pip install -r requirements.txt
python -m pipeline report
python -m unittest discover -s tests/pipeline -v

# Use a separately reviewed operator registry; the bundled registry enables demo only.
python -m pipeline --sources C:/CardLab/private/sources.json ingest --input C:/CardLab/private/cards.csv --source licensed-source
python -m pipeline --sources C:/CardLab/private/sources.json prepare --limit 20 --vision
python -m pipeline --sources C:/CardLab/private/sources.json ingest-evidence --input C:/CardLab/private/evidence-bundle.json --source licensed-source
# Only needed once if that exact source/rule mapping is not already pinned:
python -m pipeline --sources C:/CardLab/private/sources.json review-evidence --id 1 --approve --note "Checked all rule values, product and packaging against the immutable official document."
python -m pipeline --sources C:/CardLab/private/sources.json build --version 2026-11-reviewed --catalog C:/CardLab/private/catalog.json --rules C:/CardLab/private/rules.json --dry-run
python -m pipeline --sources C:/CardLab/private/sources.json build --version 2026-11-reviewed --catalog C:/CardLab/private/catalog.json --rules C:/CardLab/private/rules.json
python -m pipeline --sources C:/CardLab/private/sources.json publish --version 2026-11-reviewed --dry-run
python -m pipeline --sources C:/CardLab/private/sources.json publish --version 2026-11-reviewed
python -m pipeline --sources C:/CardLab/private/sources.json rollback --version PREVIOUS_REVIEWED_VERSION --dry-run
python -m pipeline --sources C:/CardLab/private/sources.json rollback --version PREVIOUS_REVIEWED_VERSION
```

`--data-dir C:/CardLab/private/data` or `CARDLAB_DATA_DIR` changes the default
`var/cardlab`. `CARDLAB_SOURCES` changes the registry path. Python intentionally
does not automatically load `.env`; export chosen values into the process
environment. Keys belong only in environment variables, never frontend variables.

`ingest` requires actual source permission. `prepare --vision` fully decodes each
image and runs identity recognition plus an independent model/provider verifier. When
both exactly match immutable imported identity, it appends `approved`; human
approval is **not required per image**. Optional `review --reject` spot-checks can
still block a record. Plain `prepare` produces `prepared` without inventing an AI
review; it may then be approved through an explicit human review if AI is unused.
Missing AI config/decoders, disagreements and errors produce `quarantine`.
Quarantined or plain-prepared records can be retried with `--vision`; already
approved/rejected records are skipped. Re-ingest changed inputs/source grants for
a new review. The CLI returns nonzero on a blocked build/publish, while prepare
returns structured per-item counts.

`build --dry-run` performs all checks and writes reports/audit entries without
creating a release. `publish/rollback --dry-run` verify existing releases without
changing public files or the current manifest. A reused version is rejected;
choose a new version for every build. Failed builds, failed AI and failed asset
verification leave the current manifest untouched.

## Source registry and imports

The registry is `{ "schemaVersion": 1, "sources": [...] }`. Example structure for
an actual grant **after permission is obtained**, with operator-supplied values:

```json
{
  "id": "licensed-source",
  "enabled": true,
  "allowLocal": true,
  "allowLocalRoots": [],
  "allowAiProcessing": true,
  "allowDerivatives": false,
  "permissionStatus": "approved",
  "usageBasis": "permission",
  "rightsCleared": true,
  "permissionReference": "Private grant reference including display/derivation scope and dates",
  "allowedHosts": ["your-permitted-source.example"],
  "purpose": "real",
  "approvedEvidenceClaims": []
}
```

This illustrative hostname is not an available card source. Do not mark sources
approved without permission. A registry may use `usageBasis: license` for a
license, or `original` + `purpose: demo` for operator-created demo work.
`permissionReference` is mandatory. Registry snapshots must still match at review,
build and publish; changed/revoked grants require a new import and review.
`allowAiProcessing` must be explicitly true before sending images to any model;
`allowDerivatives` must additionally be true for generation under a real license.
Use `purpose: real-evidence` for a separately permitted official rules source.
`approvedEvidenceClaims` pins exact reviewed source-to-rule hashes, as described
below; it is not an override for arbitrary model claims.

CSV has a header row. JSON accepts an object array or `{ "records": [...] }`.
Fields for each source image:

| Field                                                | Meaning                                                                                                                                                                                                                                                        |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cardId`, `name`, `number`, `language`, `materialId` | Exact source identity, all required at preparation. They must later equal the catalog card and product language.                                                                                                                                               |
| `imageAssetId`                                       | Stable image identity; defaults to `cardId`. Use a separate import record/ID for a back image.                                                                                                                                                                 |
| `sourceUrl`                                          | Traceable original URL. Real builds require HTTPS and an exact source allowlist hostname.                                                                                                                                                                      |
| `imagePath`                                          | Original local raster path within the import bundle directory. `..`, absolute paths outside that bundle and symlink/junction escapes are rejected. Trusted external paths require an explicit absolute `allowLocalRoots` entry in the source grant.            |
| `backImagePath`                                      | Optional local reverse from the same card for reading a printed number during both independent vision reviews. The immutable bytes remain in the source store.                                                                                                 |
| `imageSourceUrl`                                     | Optional permitted HTTPS download instead of `imagePath`.                                                                                                                                                                                                      |
| `derivedImageAssetId`                                | Optional stable identity for an AI-derived output; defaults to `<imageAssetId>-derived`.                                                                                                                                                                       |
| `editableMaskPath`                                   | Explicit grayscale binary PNG, inside the same permitted bundle roots, required for `derivedVisual` and `restoration`. Black protects original pixels; white permits editing. It must match original dimensions, include both colors, and is stored immutably. |
| `editableMaskSourceUrl`                              | Permitted HTTPS download alternative for that explicit edit mask. A model-generated mask never silently authorizes an edit.                                                                                                                                    |

Network CSV/JSON imports are also permitted when their source host is allowlisted.
Remote records cannot request local filesystem images. All requests check exact
host allowlists, HTTPS, public DNS addresses and each redirect. TCP destinations
are pinned to checked IPs, with TLS host verification retained; proxies and ambient
credentials are not used. Loopback/private/link-local/reserved IPs, credentials in
URLs, non-443 ports and redirect allowlist escapes are blocked. Topps/TCDB automatic
crawling is blocked regardless of an allowlist entry. A 403 fails without bypass.
The bounded client downloads at most 20 MB and follows at most three redirects.

Unmodified source bytes and exact import files are retained by SHA-256. Pillow
container `verify()` followed by a separate complete `load()` checks single-frame
PNG/JPEG/WebP images, dimensions and decompression limits. Header-only fake images
are rejected; missing codecs quarantine. The pipeline rejects SVG entirely, so
SVG scripts, external links and entities cannot enter real asset releases. The
frontend's authored demo vectors are separate from this real-image path. The
default never crops, removes a watermark, fills identity or fabricates a scan.

## Optional image/OCR/AI preparation

```powershell
# Complete raster decoding is required; OCR/OpenCV are optional additions.
python -m pip install -r requirements.txt
python -m pip install -r requirements-optional.txt
python -m pipeline --sources C:/CardLab/private/sources.json prepare --limit 10 --opencv --require-ocr
python -m pipeline --sources C:/CardLab/private/sources.json prepare --limit 2 --vision
python -m pipeline --sources C:/CardLab/private/sources.json prepare --limit 1 --generate texture
```

OpenCV creates a separate thresholded OCR aid. OCR additionally requires Tesseract
and language data and must match imported name/number. Unsupported dependencies,
missing engines, mismatches and missing AI configuration quarantine the record.
Optional package wheels may be unavailable on a new Python release; there is no
silent fallback that reports OCR/AI success.

Adapters support `PROTOCOL=gateway` (default for the existing custom JSON
contract) and `PROTOCOL=openai-compatible` (direct Chat Completions/Images HTTP).
Configure `CARDLAB_<ROLE>_PROTOCOL`, `ENDPOINT`, `PROVIDER`, `MODEL`, `API_KEY`,
`ALLOWED_HOSTS`, where ROLE is VISION, VERIFIER, or GENERATION.
Provider credentials come only from environment variables. Endpoint HTTPS/DNS
checks match ingestion; credential-bearing POSTs never follow redirects. Logs
expose sanitized status/errors rather than raw provider bodies, keys or queries.

`.env.example` has a complete direct API configuration using
`https://api.openai.com/v1`, `api.openai.com` allowlists, `gpt-6.1-terra` for source review,
`gpt-6.2-sol` for an independent review, and `gpt-image-2.5-sunburst` for optional
layers. Supply your own key for each role and export the variables into the Python
process. Provider/model names and API base URLs are configurable; using one
provider with different models is supported. Actual model access depends on your
account. No custom gateway or OpenAI SDK is required.

Direct vision uses multimodal `/chat/completions`, base64 source images and strict
JSON Schema. The response must include exact identity and visible OCR
`name/number/language`; refusals, truncated responses, duplicate JSON keys,
Markdown wrappers and OCR mismatches quarantine. `JSON_MODE=json_object` supports
compatible servers lacking JSON Schema while retaining the same strict local
parser. The verifier receives the original image in a separate request, without
the first model's explanation or approval. Image layers use `/images/generations`
only for abstract textures, and multipart `/images/edits` for mask layers or
explicitly masked derived visuals. Only one base64 image result is accepted;
remote result URLs are never fetched. See the official
[Chat Completions reference](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create),
[structured outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs)
and [image edits reference](https://developers.openai.com/api/reference/resources/images/methods/edit).

Gateway request/response contract:

- `identify` / `verify-identity`: request includes `model`, `imageBase64`,
  `expectedIdentity`; response `{ "approved": true, "identity": { ... } }` must
  exactly match `cardId/name/number/language/materialId`.
- `generate-derived`: request includes original bytes/hash, exact expected
  identity, `kind`, constraints and `editAttempt`; response `{ "imageBase64": "..." }`.
- `verify-derived`: request contains original and candidate bytes plus expected
  identity/kind; response additionally requires `preservesOriginal: true` and the
  matching `kind`.

The verifier must use a different model or provider. Identity analysis and an
independent verdict precede generation. Only `texture`, `mask`, `derivedVisual` and `restoration`
are accepted. There is one initial generation and at most two edits; each is
independently verified. Texture and binary mask outputs remain independent layers
and cannot be assigned as a card front or back. `restoration` restricts the masked edit to glare or substrate damage in the same physical scan. `derivedVisual` and `restoration` require an
explicit imported edit mask; a whole-card mask or missing mask is rejected before
calling a model. The candidate is composited deterministically: every black-mask
pixel comes directly from the original, regardless of model claims. Only the
candidate layer may be resized. Build/publish repeat protected-pixel checks using
the immutable mask and original. A VLM `preservesOriginal` flag never overrides
these checks. Model results cannot alter source identity, rights or original scans.
Accepted outputs are separately labeled
`derived-visual` and retain an original reference. Passing independent source and
derived-image verification creates an AI approval; human spot-checks are optional. Results
cache by source content, model/provider/endpoint hash, identity, operation and edit
attempt; changing any of these invalidates the relevant key.

No image or model call was made to obtain the included test fixtures; tests inject
fake adapters and mock DNS/HTTP. Supply real provider configuration only when you
intend to call that provider and have permission to send the source images.

## Dataset and release contract

`catalog.json` uses the exact `ProductDataset` structure in
`src/lib/domain/types.ts`: `schemaVersion: 1`, `version`, `mode`, `product`, `cards`,
`materials`, `imageAssets`, `rules`, `evidence`, `coverage`. `build --version`
sets the output version. `rules.json` may be the `DatasetRules` object or an object
containing `rules` and optional reviewed `evidence` / `coverage` replacements.
This is not a merge of products or packaging variants.

Inline `reviewStatus: verified` is insufficient. Every real evidence entry must
also match an approved immutable source-to-rule claim in SQLite. Import a bundle:

```json
{
  "productId": "exact-product-id",
  "packaging": "exact-packaging-id",
  "rules": {
    "modelVersion": "reviewed-model",
    "kind": "slot-weighted",
    "independentPacks": true,
    "slots": []
  },
  "evidence": [
    {
      "evidence": {
        "id": "exact-dataset-evidence-id",
        "title": "Official rules",
        "type": "official",
        "url": "https://your-permitted-source.example/rules",
        "reviewStatus": "verified",
        "productId": "exact-product-id",
        "packaging": "exact-packaging-id",
        "event": "card-per-slot",
        "retrievedAt": "2026-11-18T00:00:00Z",
        "excerpt": "Actual reviewed source excerpt"
      },
      "sourcePath": "official-source.pdf"
    }
  ]
}
```

The illustrative empty slots must be replaced with the actual complete rules.
`sourceDocumentUrl` can replace `sourcePath` for an explicitly allowed download;
local evidence files follow the same bundle-root restrictions as images. An
assumption without `evidence.url` must supply a traceable permitted `sourceUrl` on
its bundle entry. The import retains original source bytes and reports
`documentSha256` and `claimSha256`. The claim hashes the source document, **entire**
evidence object, exact product/packaging and **all** rule parameters together.
The source URL must belong to the grant's exact HTTPS host allowlist.

A reviewer must confirm a new document-to-rule mapping once using
`review-evidence`, or configure its exact `claimSha256` in the source registry's
`approvedEvidenceClaims` list before import. A pinned mapping is approved
automatically on import. This is an explicit initial source mapping, not an AI
claim that a page is official. Subsequent unattended builds need no repeated human
step when document hashes, evidence, product, packaging, rule parameters and source
grant still match. Changing any odds weight, excerpt, URL or packaging breaks the
binding. An optional human rejection remains effective on recurring imports.
No model can create or approve a new odds mapping by reporting `approved: true`.

Real releases require complete selectable card/material/rule/probability/rights
coverage; verified official pack structure bound to exact product and packaging;
verified per-card odds, or verified category odds plus an explicit uniform-inside-
category assumption whose weights agree; independent packs; traceable front
images; and verified artwork-sharing evidence when artwork keys repeat. Assumed
or estimated per-card slots are blocked. A complete card pool equals the union of
all selectable entries. This does not model box guarantees or convert category,
per-box and per-pack statements into unsupported per-card probabilities.

Every declared image must match an independently AI-approved or explicitly
human-reviewed immutable source hash, source
URL, exact identity and still-permitted registry snapshot. Real sources must use
permission/license. Derived outputs must reference the actual original, and
material mask/texture URLs must appear in the reviewed asset manifest. Direct
card URLs must agree with their reviewed asset IDs. Demo builds are supported but
cannot use `publish` to become real releases.

Files:

```text
var/cardlab/
  pipeline.sqlite3          # private append-only provenance and review history
  originals/ab/<sha256>      # immutable input and original scan bytes
  prepared/<sha256>.*       # separate optional processing/derived output
  reports/<version>/missing-assets.json
  reports/<version>/diff.json
  reports/latest.json
  releases/<version>/dataset.json
  releases/<version>/release.json
  releases/<version>/assets/*
  releases/<version>/snapshots/{catalog,rules,sources,evidence-claims}.json
  releases/<version>/snapshots/evidence/<document-sha256>
  public/data/releases/<version>/{dataset.json,assets/*}
  public/data/current.json
```

The public manifest is `{ schemaVersion: 1, version, mode: "real", datasetUrl,
sha256, publishedAt }`, with URLs rooted at `/data/releases/<version>/`. Only
`public/data/` is suitable for a public deployment. Never publish the SQLite file,
original import payloads, private snapshots, cache or permission records. A
separately authorized deployment may copy `public/data/` to `static/data/` before
building the site, or upload that tree to a CDN at the same path. Building the
frontend alone does not automatically publish private pipeline output.

The automatic path after one-time source permission and exact rules-mapping
configuration is: `ingest` → `prepare --vision` → `ingest-evidence` (pinned claims)
→ `build` → `publish`. It needs actual provider credentials for vision/verifier,
permission to send images, decodable source scans, the original official evidence
documents and approved exact rule mappings. No per-card manual action or per-pack
API call is required. Missing configuration remains a reported gap; no real NBA
source or rule approval is bundled.

## CI, monthly review and deployment

`monthly-update` provides the complete incremental workflow once source grants,
exact evidence mappings, permitted inputs and provider keys are configured:

```powershell
python -m pipeline --sources C:/CardLab/private/sources.json monthly-update --config C:/CardLab/private/monthly.json --dry-run
python -m pipeline --sources C:/CardLab/private/sources.json monthly-update --config C:/CardLab/private/monthly.json
```

The configuration file uses paths relative to itself:

```json
{
  "jobs": [{ "source": "licensed-source", "input": "cards.json" }],
  "evidence": [{ "source": "licensed-rules", "input": "evidence-bundle.json" }],
  "prepare": { "vision": true, "limit": 1000, "requireOcr": false },
  "release": {
    "catalog": "catalog.json",
    "rules": "rules.json",
    "version": "monthly-{timestamp}-{contentHash}",
    "publish": true
  }
}
```

It reuses identical ingests and approved assets, prepares new/quarantined records,
verifies registered evidence, builds a complete immutable candidate and switches
the local manifest only after all checks pass. Unchanged inputs verify and reuse
the current release. Quarantine, missing mappings, API failures and invalid builds
preserve the last good manifest. A private `monthly/last-success.json` tracks the
input fingerprint and successful release. Use a persistent `--data-dir` to retain
incremental reviews, caches and rollback history. `--dry-run` never calls AI or
publishes; missing prior approvals therefore remain reported blockers. Omit
`release.publish` or set it false to build without switching the manifest. An
optional `prepare.generate` selects a permitted layer; `derivedVisual` still
requires each imported record's explicit editable mask.

`ci.yml` runs npm clean install, type checks, unit tests, static build and offline
Python tests. `monthly-data-review.yml` has a monthly schedule and manual trigger,
but is disabled until repository variable `CARDLAB_MONTHLY_ENABLED=true` and actual
`CARDLAB_MONTHLY_CONFIG` / `CARDLAB_SOURCE_REGISTRY` repository paths are set. A job
config is `{ "jobs": [{ "source": "licensed-source", "input": "permitted.csv" }] }`
with local paths relative to that config or approved HTTPS input URLs. Empty or
unapproved sources fail. The default workflow mode ingests/prepares/reports for
review without AI or publication. Set `CARDLAB_MONTHLY_MODE=publish` only with a
persistent private runner (`CARDLAB_MONTHLY_RUNNER`), persistent
`CARDLAB_MONTHLY_DATA_DIR`, complete monthly-update config, pinned source mappings
and actual model secrets/variables to enable the full command. Publication is a
local verified data tree, not an automatic Cloudflare deployment. CI artifacts
include reports only; private provenance and originals remain on the private runner.

`deploy-cloudflare.yml` runs solely through manual dispatch in GitHub's
`production` environment. It fails before deployment if actual
`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` secrets or
`CLOUDFLARE_PAGES_PROJECT` variable are missing, verifies the project, and uses
Wrangler to deploy the static `build/` output. Protect that environment with your
review policy. No Cloudflare project, token, domain or deployment exists merely
because workflow/config files are present.

See `DATABASE_SCHEMA.md` for the actual implemented SQLite schema and backup scope.
