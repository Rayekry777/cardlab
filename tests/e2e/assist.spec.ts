import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
test('local single-layer task and explicit import', async ({ page }) => {
  await page.goto('/studio/');
  await page.getByText('AI 辅助制卡 · API / Agent').click();
  await page.getByLabel('制作要求').fill('纯色背景');
  const download = page.waitForEvent('download');
  await page.getByText('导出 Agent 任务').click();
  const job = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(job).toMatchObject({
    format: 'CardLab.task/1',
    allowExternal: false,
    layer: 'background',
    input: '',
  });
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 50;
    canvas.height = 70;
    return canvas.toDataURL();
  }, undefined);
  const image = Buffer.from(data.split(',')[1], 'base64');
  const { createHash } = await import('node:crypto');
  const result = {
    format: 'CardLab.result/1',
    project: job.project,
    jobId: job.jobId,
    layer: job.layer,
    width: 50,
    height: 70,
    image: data,
    sha256: createHash('sha256').update(image).digest('hex'),
  };
  const input = page.locator('input[accept=".clresult"]');
  const upload = (obj: object) =>
    input.setInputFiles({
      name: 'return.clresult',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(obj)),
    });
  await upload({ ...result, sha256: 'invalid' });
  await expect(page.locator('.assist [role=status]')).toContainText('校验失败');
  await upload(result);
  await page.getByText('应用候选').click();
  await expect(page.locator('.assist [role=status]')).toContainText('已应用，可撤销');
  await upload(result);
  await expect(page.locator('.assist [role=status]')).toContainText('任务已应用');
});
