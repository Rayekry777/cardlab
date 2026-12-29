// Prepare reviewed, local source photographs for the private-gallery importer.
// Never alter the catalogue or classify an image as approved from this command.
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, sep } from 'node:path';
import assert from 'node:assert/strict';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const selected = read(process.argv[2] || 'var/qa/source-discovery/native.json');
const items = selected.filter((r) => r.safeToReuse === true);
assert(items.length && new Set(items.map((x) => x.face)).size === items.length);
const root = resolve('var/cardlab/intake', hash(JSON.stringify(items)).slice(0, 16));
const allowed = ['var/qa', 'var/research'].map((p) => resolve(p) + sep);
mkdirSync(root, { recursive: true });
const audit = read('docs/nba-art-quality.json');
const index = read('src/lib/data/nba-local-art.json').cards;
const checklist = read('src/lib/hobby/data/v1.json');
const cards = [];
const browser = await chromium.launch({ channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage();
  // No URLs or credentials leave the machine.
  await page.route('**/*', (route) => route.abort());
  for (const input of items) {
    const [id, side] = input.face.split('/');
    const [variantId, number] = id.split(':');
    const event = checklist.events.find((e) => e.id === variantId);
    const identity = checklist.groups[event?.group]?.[number];
    assert(Array.isArray(identity), 'Missing checklist entry for ' + id);
    const card = index.find((c) => c.id === id) ?? { name: identity[0], team: identity[1] ?? '' };
    assert(card && ['front', 'back'].includes(side) && input.face === id + '/' + side);
    const prev = card[side + 'Art'];
    const src = audit.sides.find((r) => r.id === id && r.side === side);
    const alternate = input.replacement === true;
    const path = resolve(input.rawPath);
    assert(allowed.some((prefix) => path.startsWith(prefix)));
    const raw = readFileSync(path);
    assert.equal(hash(raw), input.rawSha256);
    assert.equal(src?.display?.sha256 ?? null, input.displaySha256);
    if (!alternate) {
      assert.equal(prev?.originalSha256, input.rawSha256);
      assert(
        input.registration?.inliers >= 100 &&
          input.registration.rms < 1 &&
          input.registration.coverage > 0.25,
      );
      assert.equal(src.sourcePage, input.sourcePage);
    } else {
      assert(
        input.note?.trim() &&
          input.originalImageUrl?.startsWith('https://') &&
          input.sourcePage?.startsWith('https://'),
      );
    }
    const mime = path.match(/\.jpe?g$/i) ? 'jpeg' : path.split('.').pop().toLowerCase();
    assert(['jpeg', 'png', 'webp'].includes(mime));
    const originalFile = input.rawSha256 + '.' + mime;
    const corners = input.corners;
    assert(
      corners.length === 4 &&
        corners.every(
          ([x, y]) =>
            Number.isFinite(x) &&
            Number.isFinite(y) &&
            x >= 0 &&
            x < input.width &&
            y >= 0 &&
            y < input.height,
        ),
    );
    const lengths = corners.map(([x, y], i) => {
      const [b, c] = corners[(i + 1) % 4],
        [d, e] = corners[(i + 2) % 4];
      assert((b - x) * (e - c) - (c - y) * (d - b) > 0, 'Mirrored or crossed corners');
      return Math.hypot(x - b, y - c);
    });
    const w = Math.floor(Math.min(lengths[0], lengths[2]));
    const h = Math.floor(Math.min(lengths[1], lengths[3]));
    // A marked reference can replace a visibly obstructed photograph or
    // an absent side. Retain its real dimensions so print QA excludes it.
    const reference = input.referenceOnly === true;
    if (reference) {
      assert(alternate && (!src?.display || src.quality === 'upgrade-needed'));
      assert(Math.min(w, h) < 750 && input.note.includes('Reference only'));
    }
    assert(
      Math.min(w, h) >= (reference ? 600 : 750) &&
        Math.abs(Math.min(w, h) / Math.max(w, h) - 5 / 7) < 0.035,
      input.face + ' insufficient native extent',
    );
    if (!alternate) assert(Math.min(w, h) > Math.min(src.display.width, src.display.height));
    const gain = input.gainRGB || [1, 1, 1];
    assert(gain.length === 3 && gain.every((g) => g >= 0.88 && g <= 1.12));
    const limit = input.foilChromaKnee ?? 255;
    const clarity = input.localContrast ?? 0;
    assert(Number.isFinite(clarity) && clarity >= 0 && clarity <= 1);
    assert(Number.isInteger(limit) && limit >= 85 && limit <= 255);
    assert(limit === 255 || (side === 'front' && input.note?.trim()));
    const png = await page.evaluate(
      async ({ uri, corners, w, h, sw, sh, gain, limit, clarity }) => {
        const photo = new Image();
        photo.src = uri;
        await photo.decode();
        if (photo.naturalWidth !== sw || photo.naturalHeight !== sh)
          throw Error('Orientation or source dimensions changed');
        const canvas = document.createElement('canvas');
        canvas.width = sw;
        canvas.height = sh;
        const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
        ctx.drawImage(photo, 0, 0);
        const source = ctx.getImageData(0, 0, sw, sh).data;
        const target = ctx.createImageData(w, h);
        const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners;
        // Inverse projective map of the measured quadrilateral, one resampling pass.
        const dx = x0 - x1 + x2 - x3,
          dy = y0 - y1 + y2 - y3;
        const det = (x1 - x2) * (y3 - y2) - (x3 - x2) * (y1 - y2);
        const u = (dx * (y3 - y2) - dy * (x3 - x2)) / det;
        const v = ((x1 - x2) * dy - (y1 - y2) * dx) / det;
        const ax = x1 - x0 + u * x1,
          bx = x3 - x0 + v * x3,
          ay = y1 - y0 + u * y1,
          by = y3 - y0 + v * y3;
        for (let j = 0; j < h; j++)
          for (let i = 0; i < w; i++) {
            const a = i / (w - 1),
              b = j / (h - 1),
              f = 1 / (1 + u * a + v * b);
            const x = (ax * a + bx * b + x0) * f,
              y = (ay * a + by * b + y0) * f;
            const left = Math.min(sw - 2, Math.max(0, Math.floor(x))),
              top = Math.min(sh - 2, Math.max(0, Math.floor(y)));
            const s = x - left,
              t = y - top,
              k = (top * sw + left) * 4,
              z = k + sw * 4,
              out = (j * w + i) * 4;
            for (let c = 0; c < 3; c++) {
              const above = (1 - s) * source[k + c] + s * source[k + 4 + c],
                below = (1 - s) * source[z + c] + s * source[z + 4 + c];
              target.data[out + c] = ((1 - t) * above + t * below) * gain[c];
            }
            // A smooth shoulder for clipped spectral reflections in foil photos.
            // Preserve luminance, neutral ink and all colors below the chosen knee.
            if (limit < 255) {
              const r = target.data[out],
                g = target.data[out + 1],
                b = target.data[out + 2];
              const span = Math.max(r, g, b) - Math.min(r, g, b);
              if (span > limit) {
                const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
                const factor = (limit + 28 * Math.tanh((span - limit) / 28)) / span;
                for (let c = 0; c < 3; c++)
                  target.data[out + c] = l + factor * (target.data[out + c] - l);
              }
            }
            target.data[out + 3] = 255;
          }
        if (clarity) {
          // Suppress the veil from soft sleeves without redrawing any ink.
          // Use the unmodified luma plane for every neighbourhood and taper
          // continuously towards the original at the ends of the tonal range.
          const data = target.data,
            lum = new Float32Array(w * h);
          for (let i = 0; i < lum.length; i++)
            lum[i] = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
          for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++) {
              const p = y * w + x;
              let sum = 0;
              for (const dy of [-2, 0, 2])
                for (const dx of [-2, 0, 2])
                  sum +=
                    lum[
                      Math.min(h - 1, Math.max(0, y + dy)) * w +
                        Math.min(w - 1, Math.max(0, x + dx))
                    ] *
                    (dx ? 1 : 2) *
                    (dy ? 1 : 2);
              const diff = lum[p] - sum / 16;
              const delta =
                clarity * Math.min(1, lum[p] / 32, (255 - lum[p]) / 32) * 12 * Math.tanh(diff / 12);
              for (let c = 0; c < 3; c++) data[4 * p + c] += delta;
            }
        }
        canvas.width = w;
        canvas.height = h;
        ctx.putImageData(target, 0, 0);
        return canvas.toDataURL('image/png').split(',')[1];
      },
      {
        uri: 'data:image/' + mime + ';base64,' + raw.toString('base64'),
        corners,
        w,
        h,
        sw: input.width,
        sh: input.height,
        gain,
        limit,
        clarity,
      },
    );
    const bytes = Buffer.from(png, 'base64');
    const sha256 = hash(bytes),
      file = sha256 + '.png';
    for (const [name, payload] of [
      [originalFile, raw],
      [file, bytes],
    ]) {
      const local = resolve(root, name);
      if (existsSync(local)) assert(readFileSync(local).equals(payload));
      else writeFileSync(local, payload, { flag: 'wx' });
    }
    cards.push({
      variantId,
      number,
      side,
      name: card.name,
      team: card.team,
      file,
      originalFile,
      sha256,
      originalSha256: input.rawSha256,
      source: input.sourcePage,
      originalImageUrl: input.originalImageUrl || prev?.originalImageUrl,
      replacesSha256: input.displaySha256 ?? undefined,
      reviewNote: [
        input.note,
        'Local review only. Native print rectangle ' +
          JSON.stringify(corners) +
          ' at ' +
          w +
          'x' +
          h +
          ' px. sRGB gains ' +
          JSON.stringify(gain) +
          '. Chroma knee ' +
          limit +
          '. Bounded local contrast ' +
          clarity +
          '. Source retained.',
      ].join(' '),
    });
    console.log(input.face, w, h, sha256.slice(0, 12));
  }
  const manifest = resolve(root, 'cards.json');
  writeFileSync(
    manifest,
    JSON.stringify({ schemaVersion: 1, productId: audit.productId, cards }, null, 2),
  );
  console.log(manifest);
} finally {
  await browser.close();
}
