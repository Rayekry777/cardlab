import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { localGallery } from '../../scripts/gallery-display';

const sha = '1'.repeat(64);
const foil = '2'.repeat(64);
const frontUrl = '/previews/nba-local/' + sha + '.webp';
const backUrl = '/previews/nba-local/' + foil + '.webp';
const record = { id: 'base:1', frontUrl, backUrl };
const bundle = {
  face: 'base:1/front',
  geometry: '3'.repeat(64),
  print: '4'.repeat(64),
  master: '5'.repeat(64),
  mask: '6'.repeat(64),
};
const base = 'static/previews/nba-local/';
let root: string;
function put(path: string, content: unknown) {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, JSON.stringify(content));
}
function load() {
  return localGallery(root, [record], () => {})[0];
}

describe('per-face local release pointer', () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cardlab-gallery-'));
    put(base + 'print/index.json', { [sha]: sha, [foil]: foil });
    put(base + 'masters/index.json', { [sha]: { face: bundle.face, hash: sha } });
    put(base + 'masks/' + sha + '.png', null);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('binds reference and photographed glare warnings to the exact side and current image', () => {
    put('docs/nba-art-quality.json', {
      sides: [
        { display: { url: frontUrl }, issues: ['fixed-color-reflections-on-foil'] },
        { display: { url: backUrl }, issues: ['short-edge-below-target'] },
      ],
    });
    const image = load();
    expect(image.photographedGlare).toBe(true);
    expect(image.referenceOnly).toBeUndefined();
    expect(image.backReferenceOnly).toBe(true);
    expect(image.backPhotographedGlare).toBeUndefined();
    put('docs/nba-art-quality.json', { sides: [] });
    expect(load().backReferenceOnly).toBeUndefined();
  });

  it('switches every registered resource together and leaves non-pilot faces intact', () => {
    expect(load().inkMaskUrl).toContain(sha);
    expect(load().masterUrl).toContain(sha);
    put(base + 'masks/' + bundle.mask + '.png', null);
    put(base + 'render-index.json', { version: 1, faces: { [sha]: bundle } });
    const current = load();
    expect(current.inkMaskUrl).toContain(bundle.mask);
    expect(current.masterUrl).toContain(bundle.master);
    expect(current.frontPrintUrl).toContain(bundle.print);
    expect(current.galleryPreviewUrl).toContain(bundle.print);
    expect(current.galleryTileUrl).toContain(bundle.print);
    expect(current.backPrintUrl).toContain(foil);
    const manual = { ...record, inkMaskUrl: '/reviewed.png' };
    expect(localGallery(root, [manual], () => {})[0].inkMaskUrl).toBe('/reviewed.png');
  });

  it('rejects stale face identities and never reuses legacy alpha on registered images', () => {
    put(base + 'render-index.json', {
      version: 1,
      faces: { [sha]: { ...bundle, mask: undefined } },
    });
    expect(load().inkMaskUrl).toBeUndefined();
    for (const invalid of [
      { face: 'base:1/back' },
      { mask: '../../untrusted' },
      { geometry: '' },
    ]) {
      put(base + 'render-index.json', { version: 1, faces: { [sha]: { ...bundle, ...invalid } } });
      expect(load).toThrow('Invalid render bundle');
    }
  });

  it('uses actual glare and fixed reflection labels separately on front and reverse', () => {
    put('docs/nba-art-quality.json', {
      sides: [
        {
          display: { url: frontUrl },
          glare: 'none-interfering',
          issues: ['fixed-rainbow-reflection'],
        },
        { display: { url: backUrl }, glare: 'interfering' },
      ],
    });
    expect(load().photographedGlare).toBe(true);
    expect(load().backPhotographedGlare).toBe(true);
    put('docs/nba-art-quality.json', {
      sides: [{ display: { url: backUrl }, issues: ['fixed-foil-colored-reflection'] }],
    });
    expect(load().photographedGlare).toBeUndefined();
    expect(load().backPhotographedGlare).toBe(true);
  });
});
