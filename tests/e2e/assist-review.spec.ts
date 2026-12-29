import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

test('a 2:3 reply keeps both printed edges when fitted to a 5:7 background', async ({ page }) => {
  await page.goto('/studio/');
  await page.getByText('AI 辅助制卡 · API / Agent').click();
  await page.getByLabel('制作要求').fill('保留边线');
  const download = page.waitForEvent('download');
  await page.getByText('导出 Agent 任务').click();
  const job = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1536;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 1024, 1);
    ctx.fillStyle = 'blue';
    ctx.fillRect(0, 1535, 1024, 1);
    return canvas.toDataURL();
  });
  const result = {
    format: 'CardLab.result/1',
    project: job.project,
    jobId: job.jobId,
    layer: 'background',
    width: 1024,
    height: 1536,
    image,
    sha256: createHash('sha256')
      .update(Buffer.from(image.split(',')[1], 'base64'))
      .digest('hex'),
  };
  await page.locator('input[accept=".clresult"]').setInputFiles({
    name: 'edge.clresult',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(result)),
  });
  await expect(page.getByText('应用候选')).toBeEnabled();
  const colors = await page.getByAltText('候选图层', { exact: true }).evaluate(async (element) => {
    const img = element as HTMLImageElement;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return [
      canvas.width,
      canvas.height,
      ...ctx.getImageData(500, 0, 1, 1).data,
      ...ctx.getImageData(500, 1535, 1, 1).data,
    ];
  });
  expect(colors).toEqual([1097, 1536, 255, 0, 0, 255, 0, 0, 255, 255]);
});

test('a landscape repair survives reload and only changes the selected back region', async ({
  page,
}) => {
  await page.goto('/studio/');
  const [red, blue] = await page.evaluate(() =>
    ['red', 'blue'].map((color) => {
      const canvas = document.createElement('canvas');
      canvas.width = 140;
      canvas.height = 100;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 140, 100);
      return canvas.toDataURL();
    }),
  );
  await page.getByLabel('上传背面').setInputFiles({
    name: 'back.png',
    mimeType: 'image/png',
    buffer: Buffer.from(red.split(',')[1], 'base64'),
  });
  await expect(page.getByText('恢复系列卡背')).toBeVisible();
  const open = () => page.getByText('AI 辅助制卡 · API / Agent').click();
  await open();
  await page.getByLabel('目标图层').selectOption('back');
  await page.getByLabel('局部精修').check();
  await page.getByLabel('制作要求').fill('只替换选区');
  const download = page.waitForEvent('download');
  await page.getByText('导出 Agent 任务').click();
  const job = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(job.policy).toMatchObject({
    width: 140,
    height: 100,
    scope: 'player',
    channel: 'local',
    editable: [40, 40, 60, 60],
  });
  const result = {
    format: 'CardLab.result/1',
    project: job.project,
    jobId: job.jobId,
    layer: 'back',
    width: 140,
    height: 100,
    image: blue,
    sha256: createHash('sha256')
      .update(Buffer.from(blue.split(',')[1], 'base64'))
      .digest('hex'),
  };
  const upload = () =>
    page.locator('input[accept=".clresult"]').setInputFiles({
      name: 'back.clresult',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(result)),
    });
  await upload();
  await expect(page.getByText('应用候选')).toBeEnabled();
  await page.reload();
  await open();
  const status = page.locator('.assist [role=status]');
  await expect(status).toContainText('已恢复');
  const differences = await page.locator('.assist').evaluate(async (element) => {
    async function pixels(alt: string) {
      const img = element.querySelector<HTMLImageElement>('img[alt="' + alt + '"]')!;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 140;
      canvas.height = 100;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, 140, 100).data;
    }
    const [before, after, raw] = await Promise.all(
      ['当前图层', '候选图层', '原始候选'].map(pixels),
    );
    let wrong = 0;
    for (let y = 0; y < 100; y++)
      for (let x = 0; x < 140; x++) {
        const expected = x >= 56 && x < 84 && y >= 40 && y < 60 ? raw : before;
        for (let c = 0; c < 4; c++) {
          const index = (y * 140 + x) * 4 + c;
          if (after[index] !== expected[index]) wrong++;
        }
      }
    return wrong;
  });
  expect(differences).toBe(0);
  await page.getByText('放大核对细节').click();
  const comparison = page.getByRole('dialog', { name: '逐层对比' });
  await comparison.getByLabel('缩放').selectOption({ label: '200%' });
  await comparison.getByText('当前稿').click();
  await expect(comparison.locator('img')).toHaveCSS('width', '280px');
  await comparison.getByText('关闭对比').click();
  await page.getByText('应用候选').click();
  await expect(status).toContainText('已应用');
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled();
  await page.reload();
  await open();
  await upload();
  await expect(status).toContainText('任务已应用');
});
