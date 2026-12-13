#!/usr/bin/env node
/** Validate a pipeline public/data tree, then optionally publish it to private R2. */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const VERSION = '[A-Za-z0-9][A-Za-z0-9._-]{0,79}';
const DATASET_PATH = new RegExp(`^releases/(${VERSION})/dataset\\.json$`);
const ASSET_PATH = new RegExp(
  `^releases/(${VERSION})/assets/([a-f0-9]{64})\\.(png|jpeg|jpg|webp)$`,
);
const DIRECTORY_PATH = new RegExp(`^releases(?:/${VERSION}(?:/assets)?)?$`);
const SHA256 = /^[a-f0-9]{64}$/;
const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache, max-age=0, must-revalidate';

/** @typedef {{ key: string, file: string, sha256: string, size: number, contentType: string, cacheControl: string }} UploadObject */
/** @typedef {{ bucket: string, dataDir: string, version: string, objects: UploadObject[] }} UploadPlan */
/** @typedef {{ bucket: string, dataDir: string, apply?: boolean }} UploadOptions */

/** @param {string} value */
function checkedBucket(value) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(value)) {
    throw new Error(
      '--bucket must be an explicit R2 bucket name (3–63 lowercase letters, digits or hyphens)',
    );
  }
  return value;
}

/** @param {string} root @param {string} file */
async function checkedFile(root, file) {
  const relative = path.relative(root, file);
  if (
    !relative ||
    relative.startsWith(`..${path.sep}`) ||
    relative === '..' ||
    path.isAbsolute(relative)
  ) {
    throw new Error('Public data path escapes the selected directory');
  }
  let current = root;
  for (const component of relative.split(path.sep)) {
    current = path.join(current, component);
    const entry = await lstat(current);
    if (entry.isSymbolicLink())
      throw new Error(`Symlinks are not allowed in public data: ${relative}`);
    if (current !== file && !entry.isDirectory())
      throw new Error(`Invalid public data directory: ${relative}`);
    if (current === file && !entry.isFile())
      throw new Error(`Public data must contain regular files: ${relative}`);
  }
  const resolved = await realpath(file);
  const realRelative = path.relative(root, resolved);
  if (
    realRelative.startsWith(`..${path.sep}`) ||
    realRelative === '..' ||
    path.isAbsolute(realRelative)
  ) {
    throw new Error('Public data path resolves outside the selected directory');
  }
}

/** @param {string} file */
async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** @param {string} file @returns {Promise<Record<string, unknown>>} */
async function readObject(file) {
  if ((await lstat(file)).size > 20_000_000)
    throw new Error(`Public JSON exceeds 20 MB: ${path.basename(file)}`);
  let value;
  try {
    value = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    throw new Error(`Invalid public JSON: ${path.basename(file)}`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`Expected a JSON object: ${path.basename(file)}`);
  return value;
}

/** @param {string} relative */
function contentType(relative) {
  if (relative.endsWith('.json')) return 'application/json; charset=utf-8';
  if (relative.endsWith('.png')) return 'image/png';
  if (relative.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

/** Perform every integrity and namespace check before returning any upload command.
 * @param {UploadOptions} options
 * @returns {Promise<UploadPlan>}
 */
export async function createUploadPlan(options) {
  const bucket = checkedBucket(options.bucket);
  if (typeof options.dataDir !== 'string' || !options.dataDir.trim())
    throw new Error('--data-dir is required');
  const selected = path.resolve(options.dataDir);
  const rootEntry = await lstat(selected);
  if (rootEntry.isSymbolicLink() || !rootEntry.isDirectory())
    throw new Error('--data-dir must be a real directory, not a symlink');
  const root = await realpath(selected);
  /** @type {Map<string, UploadObject>} */
  const files = new Map();

  /** @param {string} directory @param {string} prefix */
  async function visit(directory, prefix) {
    for (const name of (await readdir(directory)).sort()) {
      const relative = prefix ? `${prefix}/${name}` : name;
      const file = path.join(directory, name);
      const entry = await lstat(file);
      if (entry.isSymbolicLink())
        throw new Error(`Symlinks are not allowed in public data: ${relative}`);
      if (entry.isDirectory()) {
        if (!DIRECTORY_PATH.test(relative))
          throw new Error(`Unexpected public data directory: ${relative}`);
        await visit(file, relative);
        continue;
      }
      if (!entry.isFile()) throw new Error(`Public data must contain regular files: ${relative}`);
      if (
        relative !== 'current.json' &&
        !DATASET_PATH.test(relative) &&
        !ASSET_PATH.test(relative)
      ) {
        throw new Error(`Unexpected public data file: ${relative}`);
      }
      await checkedFile(root, file);
      files.set(relative, {
        key: `data/${relative}`,
        file,
        sha256: await hashFile(file),
        size: entry.size,
        contentType: contentType(relative),
        cacheControl: relative === 'current.json' ? REVALIDATE : IMMUTABLE,
      });
    }
  }
  await visit(root, '');
  const current = files.get('current.json');
  if (!current)
    throw new Error(
      'Published current.json is missing; run the reviewed pipeline publication first',
    );
  const manifest = await readObject(current.file);
  if (
    manifest.schemaVersion !== 1 ||
    manifest.mode !== 'real' ||
    typeof manifest.version !== 'string' ||
    !new RegExp(`^${VERSION}$`).test(manifest.version) ||
    typeof manifest.sha256 !== 'string' ||
    !SHA256.test(manifest.sha256) ||
    manifest.datasetUrl !== `/data/releases/${manifest.version}/dataset.json`
  ) {
    throw new Error('current.json must identify one same-origin real release and a SHA-256 digest');
  }
  const selectedDataset = files.get(`releases/${manifest.version}/dataset.json`);
  if (!selectedDataset || selectedDataset.sha256 !== manifest.sha256)
    throw new Error('Current dataset hash does not match current.json');

  const declared = new Set(['current.json']);
  for (const [relative, object] of files) {
    const match = DATASET_PATH.exec(relative);
    if (!match) continue;
    const version = match[1];
    const dataset = await readObject(object.file);
    if (
      dataset.version !== version ||
      dataset.mode !== 'real' ||
      !Array.isArray(dataset.imageAssets) ||
      !dataset.imageAssets.length
    ) {
      throw new Error(`Invalid real release dataset: ${relative}`);
    }
    declared.add(relative);
    for (const asset of dataset.imageAssets) {
      if (
        !asset ||
        typeof asset !== 'object' ||
        typeof asset.url !== 'string' ||
        typeof asset.sha256 !== 'string' ||
        !SHA256.test(asset.sha256)
      ) {
        throw new Error(`Invalid image asset declaration in ${relative}`);
      }
      const assetRelative = asset.url.startsWith('/data/') ? asset.url.slice('/data/'.length) : '';
      const assetMatch = ASSET_PATH.exec(assetRelative);
      const local = files.get(assetRelative);
      if (
        !assetMatch ||
        assetMatch[1] !== version ||
        assetMatch[2] !== asset.sha256 ||
        !local ||
        local.sha256 !== asset.sha256
      ) {
        throw new Error(`Release asset hash or path failed verification: ${asset.url}`);
      }
      declared.add(assetRelative);
    }
  }
  for (const relative of files.keys()) {
    if (!declared.has(relative)) throw new Error(`Undeclared file would be public: ${relative}`);
  }
  // Preserve old immutable releases for existing sessions and rollback. The single
  // mutable pointer is deliberately excluded from the sorted object sequence.
  const objects = [...files.entries()]
    .filter(([relative]) => relative !== 'current.json')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, object]) => object);
  objects.push(current);
  return { bucket, dataDir: root, version: manifest.version, objects };
}

/** @param {UploadPlan} plan @param {UploadObject} object */
async function verifyUnchanged(plan, object) {
  // Recheck directories as well as files so a replaced directory cannot become a
  // link between planning and publication.
  const rootEntry = await lstat(plan.dataDir);
  if (rootEntry.isSymbolicLink() || !rootEntry.isDirectory())
    throw new Error('Public data directory changed during upload');
  await checkedFile(plan.dataDir, object.file);
  if ((await hashFile(object.file)) !== object.sha256)
    throw new Error(`Public data changed during upload: ${object.key}`);
}

/** @returns {string} */
export function wranglerEntrypoint() {
  try {
    const require = createRequire(import.meta.url);
    const manifest = require.resolve('wrangler/package.json');
    return path.resolve(path.dirname(manifest), require(manifest).bin.wrangler);
  } catch {
    throw new Error('Apply requires local Wrangler: npm install --save-dev wrangler@4');
  }
}

/** An argument array, including paths with spaces, works without a command shell.
 * @param {UploadPlan} plan @param {UploadObject} object @param {string} entrypoint
 */
export function createWranglerCommand(plan, object, entrypoint) {
  return {
    executable: process.execPath,
    args: [
      entrypoint,
      'r2',
      'object',
      'put',
      `${plan.bucket}/${object.key}`,
      '--remote',
      '--file',
      object.file,
      '--content-type',
      object.contentType,
      '--cache-control',
      object.cacheControl,
    ],
  };
}

/** Only Wrangler's explicit missing-key error permits creating a new object.
 * Authentication errors, connection failures and unrecognised output fail closed.
 * @param {{ code: number | null, signal?: string | null, stderr: string }} result
 */
export function isMissingRemoteObject(result) {
  if (result.code !== 1 || result.signal) return false;
  const plain = result.stderr.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '');
  const errors = plain
    .split(/\r?\n/)
    .map((line) => /^(?:[X✘×]\s+)?\[ERROR\]\s+(.+)$/.exec(line.trim())?.[1])
    .filter(Boolean);
  return errors.length === 1 && errors[0] === 'The specified key does not exist.';
}

/** @param {UploadPlan} plan @param {UploadObject} object @param {string} entrypoint */
async function readRemoteHash(plan, object, entrypoint) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'cardlab-r2-check-'));
  const file = path.join(directory, 'object');
  try {
    const result = await new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          entrypoint,
          'r2',
          'object',
          'get',
          `${plan.bucket}/${object.key}`,
          '--remote',
          '--file',
          file,
        ],
        {
          shell: false,
          stdio: ['ignore', 'ignore', 'pipe'],
          env: { ...process.env, CI: 'true', NO_COLOR: '1', WRANGLER_SEND_METRICS: 'false' },
        },
      );
      let stderr = '';
      let overflow = false;
      child.stderr.on('data', (chunk) => {
        if (stderr.length + chunk.length > 64_000) {
          overflow = true;
          child.kill();
        } else stderr += chunk.toString();
      });
      let timedOut = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, 120_000);
      child.once('error', () => {
        clearTimeout(timeout);
        reject(new Error('Could not start Wrangler remote verification'));
      });
      child.once('close', (code, signal) => {
        clearTimeout(timeout);
        resolve({ code, signal, stderr: overflow || timedOut ? '' : stderr });
      });
    });
    if (result.code === 0 && !result.signal) return await hashFile(file);
    if (isMissingRemoteObject(result)) return null;
    // Never echo subprocess output: provider errors can contain private details.
    throw new Error(`Remote verification failed for ${object.key}; no objects were uploaded`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** @param {{ executable: string, args: string[] }} command @returns {Promise<void>} */
async function executeCommand(command) {
  await new Promise((resolve, reject) => {
    const child = spawn(command.executable, command.args, {
      shell: false,
      stdio: 'inherit',
      env: { ...process.env, CI: 'true' },
    });
    child.once('error', reject);
    child.once('exit', (code, signal) =>
      code === 0 ? resolve(undefined) : reject(new Error(`Wrangler failed (${signal || code})`)),
    );
  });
}

/** No cloud or subprocess action is performed unless apply is explicitly true.
 * @param {UploadOptions} options
 * @param {{ execute?: (object: UploadObject, plan: UploadPlan) => Promise<void>, remoteHash?: (object: UploadObject, plan: UploadPlan) => Promise<string | null>, progress?: (object: UploadObject) => void }} [dependencies]
 * @returns {Promise<UploadPlan>}
 */
export async function uploadPublishedData(options, dependencies = {}) {
  const plan = await createUploadPlan(options);
  if (options.apply !== true) return plan;
  const entrypoint = dependencies.execute && dependencies.remoteHash ? '' : wranglerEntrypoint();
  const execute =
    dependencies.execute ??
    (async (object, selectedPlan) =>
      executeCommand(createWranglerCommand(selectedPlan, object, entrypoint)));
  const remoteHash =
    dependencies.remoteHash ??
    (async (object, selectedPlan) => readRemoteHash(selectedPlan, object, entrypoint));
  const retained = new Set();
  // Preflight every immutable object before the first PUT. Repeated versions from
  // another pipeline store must never overwrite a release used by a live pointer.
  // Production publishers must share the deployment concurrency group: Wrangler
  // does not offer conditional PUT, so other writers must also be serialized.
  for (const object of plan.objects) {
    if (object.key === 'data/current.json') continue;
    const existing = await remoteHash(object, plan);
    if (existing === null) continue;
    if (existing !== object.sha256)
      throw new Error(
        `Immutable remote object differs: ${object.key}; choose a new release version`,
      );
    retained.add(object.key);
  }
  for (const object of plan.objects) {
    if (object.key === 'data/current.json') {
      // A failed put or any local alteration leaves the live pointer untouched.
      for (const previous of plan.objects) await verifyUnchanged(plan, previous);
    } else {
      await verifyUnchanged(plan, object);
      if (retained.has(object.key)) continue;
    }
    dependencies.progress?.(object);
    await execute(object, plan);
  }
  return plan;
}

/** @param {string[]} args @returns {UploadOptions & { help?: boolean }} */
export function parseArgs(args) {
  /** @type {UploadOptions & { help?: boolean }} */
  const options = { bucket: '', dataDir: '', apply: false };
  const seen = new Set();
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (seen.has(flag)) throw new Error(`Repeated option: ${flag}`);
    seen.add(flag);
    if (flag === '--help' || flag === '-h') {
      options.help = true;
      continue;
    }
    if (flag === '--apply' || flag === '--dry-run') {
      options.apply = flag === '--apply';
      continue;
    }
    if (flag !== '--bucket' && flag !== '--data-dir') throw new Error(`Unknown option: ${flag}`);
    const value = args[++index];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`);
    if (flag === '--bucket') options.bucket = value;
    else options.dataDir = value;
  }
  if (seen.has('--apply') && seen.has('--dry-run'))
    throw new Error('Choose --apply or --dry-run, not both');
  if (!options.help) {
    checkedBucket(options.bucket);
    if (!options.dataDir.trim()) throw new Error('--data-dir is required');
  }
  return options;
}

/** @param {string[]} args */
async function main(args) {
  const options = parseArgs(args);
  if (options.help) {
    console.log(
      'Usage: node scripts/upload-data.mjs --bucket <R2_BUCKET> --data-dir <pipeline/public/data> [--dry-run | --apply]',
    );
    console.log(
      'Default: validate and print the upload plan only. --apply writes remote R2 objects; current.json is last.',
    );
    return;
  }
  const plan = await uploadPublishedData(options, {
    progress: (object) => console.log(`Uploading ${object.key}`),
  });
  console.log(
    `${options.apply ? 'Published or retained' : 'Dry run: validated'} ${plan.objects.length} objects for ${plan.version}.`,
  );
  if (!options.apply)
    for (const object of plan.objects)
      console.log(`${object.key}  sha256=${object.sha256}  bytes=${object.size}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
