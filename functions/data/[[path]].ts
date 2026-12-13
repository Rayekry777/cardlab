/** The public data namespace deliberately excludes private pipeline snapshots. */
const VERSION = '[A-Za-z0-9][A-Za-z0-9._-]{0,79}';
const RELEASE = new RegExp(
  `^data/releases/${VERSION}/(?:dataset\\.json|assets/[a-f0-9]{64}\\.(?:png|jpeg|jpg|webp))$`,
);
const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache, max-age=0, must-revalidate';

// Small structural types keep this function independent of Workers-only globals.
export interface StoredObject {
  size: number;
  httpEtag: string;
  uploaded?: Date;
  body?: ReadableStream<Uint8Array> | null;
  writeHttpMetadata(headers: Headers): void;
}

export interface AssetBucket {
  get(key: string): Promise<StoredObject | null>;
  head(key: string): Promise<StoredObject | null>;
}

export interface DataContext {
  request: Request;
  env: { CARDLAB_ASSETS?: AssetBucket };
  next(): Promise<Response>;
}

function failure(request: Request, status: number, message: string): Response {
  return new Response(request.method === 'HEAD' ? null : message, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(status === 405 ? { Allow: 'GET, HEAD' } : {}),
    },
  });
}

function mimeType(key: string): string {
  if (key.endsWith('.json')) return 'application/json; charset=utf-8';
  if (key.endsWith('.png')) return 'image/png';
  if (key.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function matchesEtag(header: string | null, etag: string): boolean {
  const strong = (value: string) => value.trim().replace(/^W\//, '');
  return (
    header !== null &&
    header.split(',').some((value) => value.trim() === '*' || strong(value) === strong(etag))
  );
}

export async function onRequest(context: DataContext): Promise<Response> {
  const { request } = context;
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return failure(request, 405, 'Method not allowed');

  const pathname = new URL(request.url).pathname;
  // No decoding into an R2 key: encoded separators, double encoding and dot segments
  // must never expand the public namespace. Query parameters are not object keys.
  if (
    /[\\%\u0000-\u001f\u007f]/.test(pathname) ||
    pathname.includes('//') ||
    pathname.split('/').some((part) => part === '.' || part === '..')
  )
    return failure(request, 404, 'Not found');
  const key = pathname.slice(1);
  const current = key === 'data/current.json';
  if (!current && !RELEASE.test(key)) {
    // These remain normal build assets, including catalog.json and the demo JSON.
    return context.next();
  }

  const bucket = context.env.CARDLAB_ASSETS;
  if (!bucket) return failure(request, 404, 'Not found');
  let object: StoredObject | null;
  try {
    object = await (request.method === 'HEAD' ? bucket.head(key) : bucket.get(key));
  } catch {
    return failure(request, 503, 'Data temporarily unavailable');
  }
  // Do not fall through to a SPA document for a missing published JSON or image.
  if (!object) return failure(request, 404, 'Not found');

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  // The namespace, rather than editable R2 metadata, determines these headers.
  headers.set('Content-Type', mimeType(key));
  headers.set('Cache-Control', current ? REVALIDATE : IMMUTABLE);
  headers.set('ETag', object.httpEtag);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.delete('Access-Control-Allow-Origin');
  if (object.uploaded) headers.set('Last-Modified', object.uploaded.toUTCString());
  if (matchesEtag(request.headers.get('If-None-Match'), object.httpEtag)) {
    headers.delete('Content-Length');
    return new Response(null, { status: 304, headers });
  }
  headers.set('Content-Length', String(object.size));
  return new Response(request.method === 'HEAD' ? null : object.body, { headers });
}
