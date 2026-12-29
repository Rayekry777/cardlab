import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { stormPack } from './storm-fixture.mjs';

const slot = (stage: Locator, n: number) => stage.locator(`.fan-card[data-card-index="${n}"]`);
const card = (stage: Locator, n: number) => slot(stage, n).locator('.holo-card');

async function setQuality(page: Page, level: number) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(
    (value) => localStorage.setItem('cardlab:quality', String(value)),
    level,
  );
}

async function deal(stage: Locator) {
  await stage.locator('.grab-zone').press('Enter');
  await expect(card(stage, 1)).toHaveAttribute('aria-disabled', 'false', { timeout: 12000 });
  await expect(card(stage, 0)).toHaveClass(/face-visible/);
}

async function expectStill(root: Locator) {
  const sky = root.locator('.storm-sky');
  await expect(sky).toHaveClass(/\bfrozen\b/);
  await expect(sky.locator('.discharge')).toHaveCount(0);
  await expect.poll(() => sky.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
}

const budgets = [
  { name: 'low', fps: 0, foil: 0 },
  { name: 'medium', fps: 15, foil: 12 },
  { name: 'high', fps: 24, foil: 24 },
  { name: 'ultra', fps: 30, foil: 40 },
];

for (const [level, name] of ['auto', ...budgets.map((item) => item.name)].entries()) {
  test(`${name} quality applies the sky budget at both tear and reveal`, async ({ page }) => {
    await setQuality(page, level);
    const stage = await stormPack(page);
    const sky = stage.locator('.storm-sky');
    await expect(sky.locator('.bank.loaded')).toBeVisible();
    // Capture the short tear in the same frame as the DOM update. In automatic
    // mode the budget may change between the two cues on a slower device.
    const trace = await stage.evaluateHandle((root) => {
      const frames: { phase: string; fps: number; foil: number; arc: boolean }[] = [];
      const observer = new MutationObserver(() => {
        const phase = root.getAttribute('data-storm');
        if (!phase) return;
        const sky = root.querySelector<HTMLElement>('.storm-sky')!;
        frames.push({
          phase,
          fps: sky.classList.contains('frozen')
            ? 0
            : Number(sky.style.getPropertyValue('--drift-fps')),
          foil: sky.querySelectorAll('.foil').length,
          arc: !!sky.querySelector('canvas.arc'),
        });
        if (phase === 'reveal') observer.disconnect();
      });
      observer.observe(root, { attributes: true, attributeFilter: ['data-storm'] });
      return frames;
    });
    await deal(stage);
    if (level === 1) await expectStill(stage);
    await card(stage, 1).press('Enter');
    await expect(slot(stage, 1).getByText(/模拟印号.*1\/5/)).toBeVisible();
    await expect(stage).toHaveAttribute('data-impact', '2');
    const frames = await trace.jsonValue();
    await trace.dispose();
    expect(frames.map((frame) => frame.phase)).toEqual(['tear', 'reveal']);
    for (const frame of frames) {
      const budget = level ? budgets[level - 1] : budgets.find((item) => item.fps === frame.fps);
      expect(budget).toBeDefined();
      expect(frame.fps).toBe(budget!.fps);
      expect(frame.foil).toBe(frame.phase === 'tear' ? budget!.foil : 0);
      expect(frame.arc).toBe(budget!.fps > 0);
    }
  });
}

test('changing reduced motion cancels the active close-up and resumes only on a new flip', async ({
  page,
}) => {
  await setQuality(page, 4);
  const stage = await stormPack(page, { legendary: true });
  await deal(stage);
  await card(stage, 3).press('Space');
  await expect(stage).toHaveAttribute('data-storm-tier', '4');
  await expect(stage.locator('.storm-sky .arc')).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expectStill(stage);
  await expect(stage).not.toHaveAttribute('data-storm', /.+/);
  await expect(card(stage, 3)).toHaveClass(/face-visible/);
  await card(stage, 1).press('Enter');
  await expect(slot(stage, 1).getByText(/模拟印号.*1\/5/)).toBeVisible();
  await expect(stage).toHaveAttribute('data-impact', '2');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(stage.locator('.storm-sky')).not.toHaveClass(/\bfrozen\b/);
  await expect(stage).not.toHaveAttribute('data-storm', /.+/);
  await card(stage, 2).press('Space');
  await expect(stage).toHaveAttribute('data-storm-slot', '2');
  await expect(page.getByRole('button', { name: /本批售罄/ })).toBeEnabled();
});

test('quiet mode also keeps on-demand replays still at ultra quality', async ({ page }) => {
  await setQuality(page, 4);
  const stage = await stormPack(page, { show: 'quiet' });
  await deal(stage);
  await expectStill(stage);
  await card(stage, 1).press('Enter');
  await slot(stage, 1)
    .getByRole('button', { name: /^放大查看/ })
    .click();
  const detail = page.getByRole('dialog', { name: '卡片检视' });
  await detail.getByRole('button', { name: '重看特写', exact: true }).click();
  const replay = page.getByRole('dialog', { name: '重看特写', exact: true });
  await expect(replay.getByText(/模拟印号\s*1\/5/)).toBeVisible();
  await expectStill(replay);
  await expect(replay.locator('.print')).not.toHaveClass(/\brolling\b/);
  await page.keyboard.press('Escape');
  await expect(detail.getByText(/模拟印号\s*1\/5/)).toBeVisible();
  await expect(stage).toHaveAttribute('data-impact', '0');
});

test('without WebGL and Web Audio, the 2D storm and printed cards remain usable', async ({
  page,
}) => {
  await setQuality(page, 3);
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value(this: HTMLCanvasElement, type: string, ...args: unknown[]) {
        if (/^(experimental-)?webgl2?$/.test(type)) {
          document.documentElement.dataset.deniedGl = 'true';
          return null;
        }
        return Reflect.apply(original, this, [type, ...args]);
      },
    });
    for (const key of ['AudioContext', 'webkitAudioContext']) {
      Object.defineProperty(window, key, {
        get() {
          document.documentElement.dataset.deniedAudio = 'true';
          return undefined;
        },
      });
    }
  });
  const stage = await stormPack(page);
  await deal(stage);
  await card(stage, 1).press('Space');
  await expect(stage.locator('.storm-sky canvas.arc')).toHaveCount(1);
  await expect(slot(stage, 1).getByText(/模拟印号.*1\/5/)).toBeVisible();
  await page.keyboard.press('Escape');
  const front = card(stage, 1).locator('.card-front');
  await expect(front.locator('.card-image')).toBeVisible();
  await expect(front.locator('.foil-reflection')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-denied-gl', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-denied-audio', 'true');
  await expect(front.locator('.optics.ready')).toHaveCount(0);
  for (const index of [2, 3]) {
    await card(stage, index).press('Enter');
    await expect(card(stage, index)).toHaveClass(/face-visible/);
  }
  await expect(page.getByRole('button', { name: /本批售罄/ })).toBeEnabled();
});
