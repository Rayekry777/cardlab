import { createHash } from 'node:crypto';
import { lstat, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createUploadPlan,
  createWranglerCommand,
  isMissingRemoteObject,
  parseArgs,
  uploadPublishedData,
  wranglerEntrypoint,
} from '../../scripts/upload-data.mjs';

const directories: string[] = [];
const digest = (data: string) => createHash('sha256').update(data).digest('hex');
const absentRemote = async () => null;

afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function fixture(versions = ['v1']) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'cardlab public data '));
  directories.push(dataDir);
  const assets: string[] = [];
  let sha256 = '';
  for (const version of versions) {
    const bytes = `approved raster bytes ${version}`;
    const hash = digest(bytes);
    const asset = path.join(dataDir, 'releases', version, 'assets', `${hash}.png`);
    await mkdir(path.dirname(asset), { recursive: true });
    await writeFile(asset, bytes);
    assets.push(asset);
    const dataset = JSON.stringify({
      mode: 'real',
      version,
      imageAssets: [
        { id: 'scan', url: `/data/releases/${version}/assets/${hash}.png`, sha256: hash },
      ],
    });
    await writeFile(path.join(dataDir, 'releases', version, 'dataset.json'), dataset);
    sha256 = digest(dataset);
  }
  const version = versions.at(-1)!;
  const current = path.join(dataDir, 'current.json');
  await writeFile(
    current,
    JSON.stringify({
      schemaVersion: 1,
      mode: 'real',
      version,
      datasetUrl: `/data/releases/${version}/dataset.json`,
      sha256,
    }),
  );
  return { dataDir, assets, current, bucket: 'cardlab-assets-test' };
}

describe('validated R2 publication', () => {
  it('defaults to dry run and requires both destination and source explicitly', () => {
    expect(
      parseArgs(['--bucket', 'cardlab-assets', '--data-dir', 'private/public/data']).apply,
    ).toBe(false);
    expect(
      parseArgs(['--bucket', 'cardlab-assets', '--data-dir', 'private/public/data', '--apply'])
        .apply,
    ).toBe(true);
    expect(() => parseArgs(['--data-dir', '.'])).toThrow('--bucket');
    expect(() => parseArgs(['--bucket', 'cardlab-assets'])).toThrow('--data-dir');
    expect(() => parseArgs(['--bucket', 'bucket;unsafe', '--data-dir', '.'])).toThrow('--bucket');
    expect(() => parseArgs(['--apply', '--dry-run'])).toThrow('not both');
  });

  it('plans every retained immutable release before current.json and performs no writes by default', async () => {
    const options = await fixture(['v1', 'v2']);
    const execute = vi.fn(async () => {});
    const plan = await uploadPublishedData(options, { execute });
    expect(execute).not.toHaveBeenCalled();
    expect(plan.objects).toHaveLength(5);
    expect(plan.objects.at(-1)?.key).toBe('data/current.json');
    expect(plan.objects.filter((object) => object.key.includes('/v1/'))).toHaveLength(2);
    expect(
      plan.objects.slice(0, -1).every((object) => object.cacheControl.includes('immutable')),
    ).toBe(true);
    expect(plan.objects.at(-1)?.cacheControl).toContain('no-cache');
  });

  it('builds a shell-free Wrangler command with one argument for each path or header', async () => {
    const plan = await createUploadPlan(await fixture());
    const object = plan.objects[0];
    const command = createWranglerCommand(plan, object, '/local tools/wrangler/bin/wrangler.js');
    expect(command.executable).toBe(process.execPath);
    expect(command.args).toEqual([
      '/local tools/wrangler/bin/wrangler.js',
      'r2',
      'object',
      'put',
      `${plan.bucket}/${object.key}`,
      '--remote',
      '--file',
      object.file,
      '--content-type',
      'image/png',
      '--cache-control',
      'public, max-age=31536000, immutable',
    ]);
    expect(object.file).toContain('cardlab public data ');
  });

  it('resolves the installed Wrangler binary through its exported package manifest', async () => {
    expect((await lstat(wranglerEntrypoint())).isFile()).toBe(true);
  });

  it('uploads the live pointer only after all immutable objects succeed', async () => {
    const options = await fixture(['v1', 'v2']);
    const keys: string[] = [];
    const plan = await uploadPublishedData(
      { ...options, apply: true },
      {
        remoteHash: absentRemote,
        execute: async (object) => {
          keys.push(object.key);
        },
      },
    );
    expect(keys).toEqual(plan.objects.map((object) => object.key));
    expect(keys.at(-1)).toBe('data/current.json');
  });

  it('rejects a changed dataset before invoking any executor', async () => {
    const options = await fixture();
    await writeFile(path.join(options.dataDir, 'releases', 'v1', 'dataset.json'), '{}');
    const execute = vi.fn(async () => {});
    await expect(
      uploadPublishedData({ ...options, apply: true }, { remoteHash: absentRemote, execute }),
    ).rejects.toThrow('Current dataset hash');
    expect(execute).not.toHaveBeenCalled();
  });

  it('rejects a corrupted asset before invoking any executor', async () => {
    const options = await fixture();
    await writeFile(options.assets[0], 'altered bytes');
    const execute = vi.fn(async () => {});
    await expect(
      uploadPublishedData({ ...options, apply: true }, { remoteHash: absentRemote, execute }),
    ).rejects.toThrow('asset hash or path');
    expect(execute).not.toHaveBeenCalled();
  });

  it('refuses private or undeclared files instead of copying the whole pipeline store', async () => {
    const options = await fixture();
    await writeFile(path.join(options.dataDir, 'pipeline.sqlite3'), 'private provenance');
    await expect(createUploadPlan(options)).rejects.toThrow('Unexpected public data file');
    await rm(path.join(options.dataDir, 'pipeline.sqlite3'));
    await writeFile(
      path.join(path.dirname(options.assets[0]), `${'f'.repeat(64)}.png`),
      'not in dataset',
    );
    await expect(createUploadPlan(options)).rejects.toThrow('Undeclared file');
  });

  it('rejects a directory symlink without traversing or uploading its target', async () => {
    const options = await fixture();
    const outside = await mkdtemp(path.join(os.tmpdir(), 'cardlab-private-'));
    directories.push(outside);
    await symlink(
      outside,
      path.join(options.dataDir, 'releases', 'v2'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await expect(createUploadPlan(options)).rejects.toThrow('Symlinks are not allowed');
  });

  it('stops after an upload failure and never invokes current.json', async () => {
    const options = await fixture();
    const keys: string[] = [];
    await expect(
      uploadPublishedData(
        { ...options, apply: true },
        {
          remoteHash: absentRemote,
          execute: async (object) => {
            keys.push(object.key);
            throw new Error('simulated R2 failure');
          },
        },
      ),
    ).rejects.toThrow('simulated R2 failure');
    expect(keys).toHaveLength(1);
    expect(keys).not.toContain('data/current.json');
  });

  it('rechecks source integrity before the live pointer, even for files already uploaded', async () => {
    const options = await fixture();
    const keys: string[] = [];
    await expect(
      uploadPublishedData(
        { ...options, apply: true },
        {
          remoteHash: absentRemote,
          execute: async (object) => {
            keys.push(object.key);
            if (object.key.endsWith('dataset.json'))
              await writeFile(options.assets[0], 'changed after asset upload');
          },
        },
      ),
    ).rejects.toThrow('Public data changed during upload');
    expect(keys).not.toContain('data/current.json');
    expect(await readFile(options.current, 'utf8')).toContain('"version":"v1"');
  });

  it('refuses an external asset URL even if the manifest dataset digest is updated', async () => {
    const options = await fixture();
    const file = path.join(options.dataDir, 'releases', 'v1', 'dataset.json');
    const dataset = JSON.parse(await readFile(file, 'utf8'));
    dataset.imageAssets[0].url = 'https://untrusted.example/scan.png';
    const bytes = JSON.stringify(dataset);
    await writeFile(file, bytes);
    const manifest = JSON.parse(await readFile(options.current, 'utf8'));
    manifest.sha256 = digest(bytes);
    await writeFile(options.current, JSON.stringify(manifest));
    await expect(createUploadPlan(options)).rejects.toThrow('asset hash or path');
  });

  it('checks all remote objects before any write and skips identical immutable bytes', async () => {
    const options = await fixture(['v1', 'v2']);
    const planned = await createUploadPlan(options);
    const checks: string[] = [];
    const writes: string[] = [];
    await uploadPublishedData(
      { ...options, apply: true },
      {
        remoteHash: async (object) => {
          checks.push(object.key);
          return object.sha256;
        },
        execute: async (object) => {
          expect(checks).toEqual(planned.objects.slice(0, -1).map((item) => item.key));
          writes.push(object.key);
        },
      },
    );
    expect(writes).toEqual(['data/current.json']);
  });

  it('preserves the live remote release when a different store reuses its version', async () => {
    const existing = await fixture();
    const remote = new Map<string, string>();
    const store = {
      remoteHash: async (object: { key: string }) =>
        remote.has(object.key) ? digest(remote.get(object.key)!) : null,
      execute: vi.fn(async (object: { key: string; file: string }) => {
        remote.set(object.key, await readFile(object.file, 'utf8'));
      }),
    };
    await uploadPublishedData({ ...existing, apply: true }, store);
    const before = new Map(remote);
    const conflicting = await fixture();
    const file = path.join(conflicting.dataDir, 'releases/v1/dataset.json');
    const changed = JSON.stringify({
      ...JSON.parse(await readFile(file, 'utf8')),
      changedInAnotherStore: true,
    });
    await writeFile(file, changed);
    const current = JSON.parse(await readFile(conflicting.current, 'utf8'));
    await writeFile(conflicting.current, JSON.stringify({ ...current, sha256: digest(changed) }));
    store.execute.mockClear();
    await expect(uploadPublishedData({ ...conflicting, apply: true }, store)).rejects.toThrow(
      'Immutable remote object differs: data/releases/v1/dataset.json',
    );
    expect(store.execute).not.toHaveBeenCalled();
    expect(remote).toEqual(before);
  });

  it.each(['authentication denied', 'network timeout', 'bucket unavailable'])(
    'performs no writes when remote verification fails: %s',
    async (message) => {
      const options = await fixture();
      const execute = vi.fn(async () => {});
      await expect(
        uploadPublishedData(
          { ...options, apply: true },
          {
            remoteHash: async () => {
              throw new Error(message);
            },
            execute,
          },
        ),
      ).rejects.toThrow(message);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it('treats only the explicit Wrangler missing-key error as absent', () => {
    expect(
      isMissingRemoteObject({ code: 1, stderr: 'X [ERROR] The specified key does not exist.\n' }),
    ).toBe(true);
    expect(
      isMissingRemoteObject({
        code: 1,
        stderr: '\u001b[31m✘ [ERROR]\u001b[0m The specified key does not exist.\n',
      }),
    ).toBe(true);
    for (const result of [
      { code: 1, stderr: 'X [ERROR] Authentication error [code: 10000]\n' },
      { code: 1, stderr: 'X [ERROR] fetch failed\n' },
      { code: 1, stderr: 'HTTP 404: Not found\n' },
      { code: 1, stderr: 'The specified key does not exist.\n' },
      {
        code: 1,
        stderr: 'X [ERROR] The specified key does not exist.\nX [ERROR] Authentication error\n',
      },
      { code: 0, stderr: 'X [ERROR] The specified key does not exist.\n' },
      { code: null, signal: 'SIGTERM', stderr: 'X [ERROR] The specified key does not exist.\n' },
    ])
      expect(isMissingRemoteObject(result)).toBe(false);
  });
});
