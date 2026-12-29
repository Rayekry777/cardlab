import { expect, test } from './fixtures';
import { fullMask, stockFoil } from '../../src/lib/experience/nba-foil';

test('foil reaches both edges and follows the print orientation inside the same viewport', async ({
  page,
}) => {
  await page.setContent(`
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      body { margin: 0; background: black }
      div { background: white; mask: center / 100% 100% no-repeat }
    </style>
    <div></div>
  `);
  const surface = page.locator('div');
  // Measure the actual CSS mask composite. Checking the DOM rectangle alone
  // misses transparent gutters introduced inside a fixed-aspect SVG.
  async function sample(mask: string, width: number, height: number) {
    await surface.evaluate(
      async (el, { mask, width, height }) => {
        const image = new Image();
        image.src = mask;
        await image.decode();
        el.style.width = width + 'px';
        el.style.height = height + 'px';
        el.style.maskImage = `url("${mask}")`;
      },
      { mask, width, height },
    );
    const png = await surface.screenshot({ scale: 'css' });
    return page.evaluate(async (data) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      const at = (x: number, y: number) =>
        ctx.getImageData(Math.floor(x * image.width), Math.floor(y * image.height), 1, 1).data[0];
      return {
        edges: [at(0.01, 0.5), at(0.99, 0.5), at(0.5, 0.01), at(0.5, 0.99)],
        shoulder: at(0.05, 0.5),
        centre: [0.18, 0.25, 0.5, 0.75, 0.82].map((x) => at(x, 0.5)),
      };
    }, png.toString('base64'));
  }
  for (const wide of [true, false, true]) {
    const [width, height] = wide ? [350, 250] : [250, 350];
    const foil = await sample(stockFoil, width, height);
    expect(Math.min(...foil.edges)).toBeGreaterThan(245);
    for (const value of foil.centre) expect(Math.abs(value - 122)).toBeLessThan(3);
    if (wide) {
      expect(foil.shoulder).toBeGreaterThan(130);
      expect(foil.shoulder).toBeLessThan(230);
    } else {
      expect(foil.shoulder).toBeGreaterThan(245);
    }
  }
  const solid = await sample(fullMask, 350, 250);
  expect(Math.min(...solid.edges, ...solid.centre)).toBeGreaterThan(250);
});
