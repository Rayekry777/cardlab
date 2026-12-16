import { chromium } from 'playwright';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import assert from 'node:assert/strict';

const origin = process.env.CARDLAB_URL || 'http://127.0.0.1:5281';
assert.equal(new URL(origin).hostname, '127.0.0.1');
const dir = mkdtempSync(join(tmpdir(), 'cardlab-offline-'));
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith('CARDLAB_STUDIO_')),
);
const browser = await chromium.launch({ channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome' });
const server = spawn('python', ['-m', 'pipeline.bridge'], {
  windowsHide: true,
  env: { ...env, PYTHONIOENCODING: 'utf-8', CARDLAB_STUDIO_ORIGIN: origin },
});
try {
  const [line] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Check local port 5282');
    }),
  ]);
  const token = line.toString().match(/配对码 (\S+)/)?.[1];
  assert.ok(token);
  const page = await browser.newPage();
  await page.goto(origin + '/studio/');
  await page.getByText('AI 辅助制卡 · API / Agent').click();
  await page.getByText('连接本机 API 服务').click();
  await page.getByLabel('本机配对码').fill(token);
  await page.getByText('查询额度和结果').click();
  await page.getByText('剩余请求上限 0', { exact: false }).waitFor({ timeout: 5000 });
  assert.equal(await page.getByText('生成候选').isDisabled(), true);
  const data = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 140;
    c.height = 100;
    return c.toDataURL();
  });
  const result = join(dir, 'landscape.png'),
    file = join(dir, 'test.cltask');
  writeFileSync(result, Buffer.from(data.split(',')[1], 'base64'));
  await page
    .locator('label')
    .filter({ hasText: '上传背面' })
    .locator('input')
    .setInputFiles(result);
  await page.getByText('恢复系列卡背', { exact: false }).waitFor({ timeout: 5000 });
  await page.getByLabel('目标图层').selectOption('back');
  await page.getByLabel('制作要求').fill('保留横向版式');
  const download = page.waitForEvent('download');
  await page.getByText('导出 Agent 任务').click();
  await (await download).saveAs(file);
  const task = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(task.width, 1400);
  assert.equal(task.allowExternal, false);
  execFileSync(
    'python',
    ['-m', 'pipeline.jobs', file, '--extract', join(dir, 'input.webp'), '--result', result],
    { windowsHide: true },
  );
  const receipt = join(dir, 'test.clresult');
  const input = page.locator('input[accept=".clresult"]');
  await input.setInputFiles(receipt);
  await page.getByText('应用候选').click({ timeout: 5000 });
  assert.match(await page.locator('.assist [role=status]').innerText(), /已应用/);
  console.log('PASS paired offline bridge, landscape export, Python validation, browser merge');
} finally {
  server.kill();
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
