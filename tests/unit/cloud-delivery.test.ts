import { describe, expect, it, vi } from 'vitest';
import {
  onRequest,
  type AssetBucket,
  type DataContext,
  type StoredObject,
} from '../../functions/data/[[path]]';

const hash = 'a'.repeat(64);
const assetPath = `/data/releases/2026-11-18/assets/${hash}.webp`;

function stored(body = '{"version":"v1"}'): StoredObject {
  return {
    size: new TextEncoder().encode(body).length,
    httpEtag: '"r2-digest"',
    uploaded: new Date('2026-11-18T00:00:00Z'),
    body: new Response(body).body,
    writeHttpMetadata(headers) {
      headers.set('Content-Type', 'application/octet-stream');
      headers.set('Cache-Control', 'public, max-age=999999');
    },
  };
}

function context(
  path: string,
  options: { method?: string; etag?: string; bucket?: AssetBucket | null } = {},
) {
  const object = stored();
  const bucket =
    options.bucket === undefined
      ? { get: vi.fn(async () => object), head: vi.fn(async () => object) }
      : options.bucket;
  const next = vi.fn(async () => new Response('static asset', { status: 200 }));
  const value: DataContext = {
    request: new Request(`https://cards.example${path}`, {
      method: options.method ?? 'GET',
      headers: options.etag ? { 'If-None-Match': options.etag } : {},
    }),
    env: bucket ? { CARDLAB_ASSETS: bucket } : {},
    next,
  };
  return { value, bucket, next };
}

describe('Cloudflare public data delivery', () => {
  it('serves the mutable pointer with revalidation, MIME and an R2 ETag', async () => {
    const setup = context('/data/current.json?cacheBust=1');
    const response = await onRequest(setup.value);
    expect(setup.bucket?.get).toHaveBeenCalledWith('data/current.json');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('no-cache, max-age=0, must-revalidate');
    expect(response.headers.get('ETag')).toBe('"r2-digest"');
    expect(response.headers.get('Last-Modified')).toBe('Wed, 18 Nov 2026 00:00:00 GMT');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(await response.json()).toEqual({ version: 'v1' });
  });

  it.each([
    ['/data/releases/v1/dataset.json', 'application/json; charset=utf-8'],
    [assetPath, 'image/webp'],
    [assetPath.replace('.webp', '.png'), 'image/png'],
    [assetPath.replace('.webp', '.jpeg'), 'image/jpeg'],
  ])('serves immutable versioned data at %s', async (path, mime) => {
    const response = await onRequest(context(path).value);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(response.headers.get('Content-Type')).toBe(mime);
  });

  it('uses R2 head without fetching or returning an object body', async () => {
    const setup = context(assetPath, { method: 'HEAD' });
    const response = await onRequest(setup.value);
    expect(setup.bucket?.head).toHaveBeenCalledWith(assetPath.slice(1));
    expect(setup.bucket?.get).not.toHaveBeenCalled();
    expect(response.headers.get('Content-Length')).toBe('16');
    expect(await response.text()).toBe('');
  });

  it.each(['"r2-digest"', 'W/"r2-digest"', '"other", W/"r2-digest"', '*'])(
    'returns a bodyless 304 for %s',
    async (etag) => {
      const response = await onRequest(context('/data/current.json', { etag }).value);
      expect(response.status).toBe(304);
      expect(response.headers.get('ETag')).toBe('"r2-digest"');
      expect(response.headers.get('Cache-Control')).toContain('no-cache');
      expect(response.headers.has('Content-Length')).toBe(false);
      expect(await response.text()).toBe('');
    },
  );

  it('returns the new representation when the ETag differs', async () => {
    const response = await onRequest(context(assetPath, { etag: '"old"' }).value);
    expect(response.status).toBe(200);
  });

  it.each(['/data/catalog.json', '/data/products/courtside-demo.json'])(
    'preserves the static build asset %s',
    async (path) => {
      const setup = context(path);
      const response = await onRequest(setup.value);
      expect(setup.next).toHaveBeenCalledOnce();
      expect(setup.bucket?.get).not.toHaveBeenCalled();
      expect(await response.text()).toBe('static asset');
    },
  );

  it.each([
    '/data/releases/v1/assets/%2e%2e%2fprivate.json',
    '/data/releases/v1/assets/%252e%252e%252fprivate.json',
    '/data/releases/v1/assets/%5cprivate.json',
    '/data//current.json',
    '/data/current.json%00',
  ])('rejects ambiguous paths before static or R2 access: %s', async (path) => {
    const setup = context(path);
    const response = await onRequest(setup.value);
    expect(response.status).toBe(404);
    expect(setup.next).not.toHaveBeenCalled();
    expect(setup.bucket?.get).not.toHaveBeenCalled();
  });

  it.each(['POST', 'PUT', 'DELETE', 'OPTIONS'])(
    'refuses %s without touching R2',
    async (method) => {
      const setup = context('/data/current.json', { method });
      const response = await onRequest(setup.value);
      expect(response.status).toBe(405);
      expect(response.headers.get('Allow')).toBe('GET, HEAD');
      expect(setup.bucket?.get).not.toHaveBeenCalled();
    },
  );

  it('returns an uncached 404 when the binding or key is missing, never an HTML fallback', async () => {
    for (const bucket of [null, { get: vi.fn(async () => null), head: vi.fn(async () => null) }]) {
      const setup = context('/data/current.json', { bucket });
      const response = await onRequest(setup.value);
      expect(response.status).toBe(404);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(setup.next).not.toHaveBeenCalled();
    }
  });

  it('keeps an R2 outage distinguishable from an unpublished release', async () => {
    const unavailable = async () => {
      throw new Error('private provider detail');
    };
    const response = await onRequest(
      context('/data/current.json', { bucket: { get: unavailable, head: unavailable } }).value,
    );
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.text()).not.toContain('private provider detail');
  });
});
