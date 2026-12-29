// CARDLAB_URL=http://127.0.0.1:5289 node scripts/storm-mix-proof.mjs
// Set CARDLAB_FFMPEG or put ffmpeg on PATH to mux automatically.
// node scripts/storm-mix-proof.mjs --mix-only reuses an existing take.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { stormPack } from '../tests/e2e/storm-fixture.mjs';

const out = 'var/qa/storm/mix';
const viewport = { width: 1600, height: 900 };

function findFFmpeg() {
  for (const command of new Set([process.env.CARDLAB_FFMPEG?.trim(), 'ffmpeg'])) {
    if (!command) continue;
    const probe = spawnSync(command, ['-version'], { windowsHide: true, timeout: 10000 });
    if (probe.status === 0) return command;
  }
}
const ffmpeg = findFFmpeg();

// Inject only into our isolated top-level preview document. The app can close
// its original graph and create a new AudioContext just for replay. Bridge
// each graph via its own MediaStream to one uninterrupted recorder.
function installMix(origin) {
  if (location.origin !== origin || window !== top) return;
  localStorage.setItem('cardlab:quality', '3');
  localStorage.setItem('cardlab:sound', 'on');
  const connect = AudioNode.prototype.connect;
  const inputs = new Map();
  const events = [];
  const mark = (name) => events.push({ name, ms: performance.now() });
  let mixer, output, recorder, start, marker;
  const chunks = [];

  function input(ctx) {
    if (inputs.has(ctx)) return inputs.get(ctx);
    const tap = ctx.createMediaStreamDestination();
    const item = { tap, peak: 0 };
    inputs.set(ctx, item);
    mark('graph-' + inputs.size);
    if (mixer) attach(item);
    return item;
  }
  function attach(item) {
    item.source = mixer.createMediaStreamSource(item.tap.stream);
    item.meter = mixer.createAnalyser();
    item.meter.fftSize = 2048;
    item.samples = new Float32Array(item.meter.fftSize);
    item.source.connect(item.meter).connect(output);
  }
  AudioNode.prototype.connect = function (destination, ...args) {
    const result = connect.call(this, destination, ...args);
    if (this.context !== mixer && destination === this.context.destination) {
      connect.call(this, input(this.context).tap, args[0] ?? 0, 0);
    }
    return result;
  };

  let meterTimer;
  window.mixProof = {
    mark,
    async begin(stage) {
      mixer = new AudioContext({ latencyHint: 'interactive' });
      await mixer.resume();
      output = mixer.createMediaStreamDestination();
      // Run the audio clock even during silence before the first interaction.
      const silence = mixer.createConstantSource();
      silence.offset.value = 0;
      silence.connect(output);
      silence.start();
      for (const item of inputs.values()) attach(item);
      recorder = new MediaRecorder(output.stream, {
        mimeType: 'audio/webm;codecs=opus',
        audioBitsPerSecond: 192000,
      });
      recorder.ondataavailable = (event) => chunks.push(event.data);
      start = performance.now();
      recorder.start();
      meterTimer = setInterval(() => {
        for (const item of inputs.values()) {
          item.meter.getFloatTimeDomainData(item.samples);
          for (const value of item.samples) item.peak = Math.max(item.peak, Math.abs(value));
        }
      }, 32);
      new MutationObserver(() => {
        const { storm, stormSlot, stormTier } = stage.dataset;
        mark(storm === 'reveal' ? 'reveal-' + stormSlot + '-tier-' + stormTier : storm || 'idle');
      }).observe(stage, { attributes: true, attributeFilter: ['data-storm'] });
      await new Promise((resolve) => setTimeout(resolve, 400));
      const slate = document.createElement('div');
      slate.style.cssText =
        'position:fixed;left:0;top:0;width:96px;height:96px;background:#00ff00;z-index:2147483647;pointer-events:none';
      const pulse = mixer.createOscillator();
      pulse.frequency.value = 1000;
      const volume = mixer.createGain();
      volume.gain.value = 0.25;
      pulse.connect(volume).connect(output);
      await new Promise((resolve) =>
        requestAnimationFrame(() => {
          marker = performance.now();
          document.body.append(slate);
          pulse.start();
          pulse.stop(mixer.currentTime + 0.08);
          resolve();
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 240));
      slate.remove();
    },
    async finish() {
      clearInterval(meterTimer);
      const stopped = new Promise((resolve, reject) => {
        recorder.onstop = resolve;
        recorder.onerror = (event) => reject(event.error);
      });
      recorder.stop();
      await stopped;
      const blob = new Blob(chunks, { type: recorder.mimeType });
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      await mixer.close();
      return {
        data,
        peaks: [...inputs.values()].map((i) => i.peak),
        origin: performance.timeOrigin,
        start,
        marker,
        events,
      };
    },
  };
}

async function perform(page) {
  const stage = await stormPack(page);
  await page.locator('.experience[data-entering=false]').waitFor();
  await stage.evaluate((node) => window.mixProof.begin(node));
  const pause = (ms) => page.waitForTimeout(ms);
  const mark = (name) => page.evaluate((name) => window.mixProof.mark(name), name);
  await pause(1050);
  const grip = await stage.locator('.grab-zone').boundingBox();
  const x = grip.x + grip.width * 0.12,
    y = grip.y + grip.height * 0.24;
  // The app maps 85% of the untransformed wrapper width to a full tear.
  const span = await stage.locator('.pack').evaluate((node) => node.offsetWidth * 0.85);
  await page.mouse.move(x, y);
  await mark('grab');
  await page.mouse.down();
  async function pull(from, to, duration) {
    const began = performance.now();
    let fraction = 0;
    while (fraction < 1) {
      await pause(12);
      fraction = Math.min(1, (performance.now() - began) / duration);
      const p = from + (to - from) * fraction;
      await page.mouse.move(x + span * p, y - 34 * p);
    }
  }
  await pull(0, 0.5, 1050);
  await mark('half');
  await pause(600);
  await pull(0.5, 0.74, 470);
  await page.mouse.up();
  await stage.locator('.fan-card[data-card-index="1"] .holo-card[aria-disabled=false]').waitFor();
  await mark('landed');
  await pause(600);
  const slot = (i) => stage.locator('.fan-card[data-card-index="' + i + '"]');
  for (const i of [1, 2, 3]) {
    await slot(i).locator('.holo-card').click();
    const shot = page.locator('.experience[data-storm-slot="' + i + '"]');
    await shot.waitFor();
    await shot.waitFor({ state: 'detached' });
    await pause(380);
  }
  await page.getByRole('button', { name: /本批售罄/ }).waitFor();
  await pause(420);
  await slot(1).locator('.holo-card').hover();
  await pause(350);
  await slot(1)
    .getByRole('button', { name: /^放大查看/ })
    .press('Enter');
  const detail = page.getByRole('dialog', { name: '卡片检视', exact: true });
  const replay = page.getByRole('dialog', { name: '重看特写', exact: true });
  const trigger = detail.getByRole('button', { name: '重看特写', exact: true });
  await trigger.waitFor();
  await pause(700);
  await mark('replay');
  await trigger.click();
  await replay.getByText(/模拟印号\s*1\/5/).waitFor();
  await replay.waitFor({ state: 'detached' });
  await trigger.waitFor();
  await mark('replay-end');
  await pause(1000);
  return page.evaluate(() => window.mixProof.finish());
}

// An ffmpeg-only installation can also locate both markers without Python.
// Crop the green slate and look for the end of the leading digital silence.
function probeFFmpegMarkers() {
  if (!ffmpeg) return;
  const probe = spawnSync(
    ffmpeg,
    [
      '-nostdin',
      '-hide_banner',
      '-nostats',
      '-copyts',
      '-i',
      out + '/video.webm',
      '-i',
      out + '/audio.webm',
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-vf',
      'crop=64:64:16:16,format=yuv420p,showinfo',
      '-af',
      'silencedetect=noise=0.12:d=0.1',
      '-f',
      'null',
      '-',
    ],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
  );
  if (probe.status !== 0) return;
  const pulse = probe.stderr.match(/silence_end:\s*([\d.]+)/);
  if (!pulse || Number(pulse[1]) > 1) return;
  for (const frame of probe.stderr.matchAll(
    /pts_time:\s*([\d.]+).*?mean:\[\s*(\d+)\s+(\d+)\s+(\d+)\]/g,
  )) {
    const [, time, y, u, v] = frame.map(Number);
    if (y > 115 && y < 210 && u < 80 && v < 65) return [time * 1000, Number(pulse[1]) * 1000];
  }
}

// Read actual encoded timestamps when PyAV is installed. This accounts for
// the compositor's first frame, Opus pre-skip and browser startup latency.
function sync(mix, firstPageOrigin) {
  const probe = spawnSync(
    'python',
    [
      '-c',
      `
import av, json, numpy as np
with av.open('video.webm') as video:
    for frame in video.decode(video=0):
        r,g,b = frame.to_ndarray(format='rgb24')[16:80,16:80].mean(axis=(0,1))
        if r < 60 and g > 210 and b < 60:
            visual = frame.time * 1000
            break
with av.open('audio.webm') as audio:
    for frame in audio.decode(audio=0):
        hits = np.flatnonzero(np.abs(frame.to_ndarray()[0]) > 0.12)
        if hits.size:
            impulse = (frame.time + hits[0] / frame.sample_rate) * 1000
            break
print(json.dumps([visual, impulse]))
`,
    ],
    { cwd: out, encoding: 'utf8', windowsHide: true },
  );
  const markers = probe.status === 0 ? JSON.parse(probe.stdout) : probeFFmpegMarkers();
  if (!markers) console.warn('Marker probe unavailable, using browser clock estimate');
  const [visual, impulse] = markers ?? [
    mix.origin + mix.marker - firstPageOrigin,
    mix.marker - mix.start,
  ];
  const videoTrimMs = Math.round(visual + 520);
  const audioTrimMs = Math.round(impulse + 520);
  return {
    video: 'video.webm',
    audio: 'audio.webm',
    viewport,
    quality: 3,
    method: markers ? 'decoded markers' : 'browser clock estimate',
    videoMarkerMs: visual,
    audioMarkerMs: impulse,
    audioOffsetMs: videoTrimMs - audioTrimMs,
    videoTrimMs,
    audioTrimMs,
    graphPeaks: mix.peaks,
    events: mix.events.map((e) => ({
      name: e.name,
      videoMs: Math.round(visual + e.ms - mix.marker),
      audioMs: Math.round(impulse + e.ms - mix.marker),
    })),
  };
}

async function record() {
  const base = new URL(process.env.CARDLAB_URL || 'http://127.0.0.1:5289');
  assert(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), 'Use a local preview server');
  const channel =
    process.env.CARDLAB_BROWSER_CHANNEL ||
    process.env.CARDLAB_CHANNEL ||
    process.env.CHANNEL ||
    'chrome';
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
    ...(channel === 'chromium' ? {} : { channel }),
    args: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  try {
    // Optional second-opening take. A separate disposable context exercises
    // the graphics pipeline. Nothing from that pack enters the recorded one.
    const warm = process.argv.includes('--warm');
    if (warm) {
      const rehearsal = await browser.newContext({
        baseURL: base.origin,
        viewport,
        reducedMotion: 'no-preference',
      });
      try {
        await rehearsal.addInitScript(() => {
          localStorage.setItem('cardlab:quality', '3');
          localStorage.setItem('cardlab:sound', 'off');
        });
        const page = await rehearsal.newPage();
        const stage = await stormPack(page);
        await page.locator('.experience[data-entering=false]').waitFor();
        await stage.locator('.grab-zone').press('Enter');
        await stage.locator('.fan-card .holo-card[aria-disabled=false]').first().waitFor();
        for (const i of [1, 2, 3]) {
          await stage.locator('[data-card-index="' + i + '"] .holo-card').press('Enter');
          const shot = page.locator('.experience[data-storm-slot="' + i + '"]');
          await shot.waitFor();
          await shot.waitFor({ state: 'detached' });
        }
      } finally {
        await rehearsal.close();
      }
    }
    const context = await browser.newContext({
      baseURL: base.origin,
      viewport,
      reducedMotion: 'no-preference',
      recordVideo: { dir: out + '/raw', size: viewport },
    });
    await context.addInitScript(installMix, base.origin);
    const page = await context.newPage();
    const firstPageOrigin = await page.evaluate(() => performance.timeOrigin);
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const video = page.video();
    const mix = await perform(page);
    await context.close();
    await video.saveAs(out + '/video.webm');
    await video.delete();
    writeFileSync(out + '/audio.webm', Buffer.from(mix.data, 'base64'));
    const report = { ...sync(mix, firstPageOrigin), warm };
    writeFileSync(out + '/sync.json', JSON.stringify(report, null, 2));
    console.log(
      out + '/sync.json',
      report.method,
      'trim (ms)',
      report.videoTrimMs,
      report.audioTrimMs,
    );
    assert.deepEqual(errors, []);
    return report;
  } finally {
    await browser.close();
  }
}

function mux(report) {
  const { videoTrimMs, audioTrimMs, graphPeaks, events } = report;
  assert(graphPeaks.filter((p) => p > 0.0001).length >= 2, 'Missing game or replay audio');
  assert(
    events.some((e) => e.name === 'replay-end'),
    'Missing end of replay',
  );
  if (!ffmpeg) {
    console.warn(
      'No local ffmpeg found. Kept both WebM tracks and sync.json in ' +
        out +
        '. Set CARDLAB_FFMPEG or add ffmpeg to PATH, then run node scripts/storm-mix-proof.mjs --mix-only.',
    );
    return;
  }
  assert(
    [videoTrimMs, audioTrimMs].every((ms) => Number.isSafeInteger(ms) && ms > 0),
    'Invalid sync.json trim times',
  );
  const file = 'var/qa/storm/CardLab-Storm.mp4';
  const temp = out + '/mix-' + process.pid + '.mp4';
  try {
    // The WebMs start at different times. Decode from the beginning and trim
    // by each track's marker PTS, then reset both clocks to the same origin.
    // Keep both ends intact even if one recorder flushes later than the other.
    const result = spawnSync(
      ffmpeg,
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-copyts',
        '-i',
        out + '/video.webm',
        '-i',
        out + '/audio.webm',
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-vf',
        'trim=start=' + videoTrimMs / 1000 + ',setpts=PTS-STARTPTS',
        '-af',
        'atrim=start=' + audioTrimMs / 1000 + ',asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0',
        '-c:v',
        'libx264',
        '-crf',
        '17',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        temp,
      ],
      { windowsHide: true, encoding: 'utf8' },
    );
    if (result.error) throw result.error;
    if (result.status !== 0) throw Error('ffmpeg failed: ' + result.stderr.trim());
    renameSync(temp, file);
    console.log(file);
  } finally {
    rmSync(temp, { force: true });
  }
}

mux(
  process.argv.includes('--mix-only')
    ? JSON.parse(readFileSync(out + '/sync.json', 'utf8'))
    : await record(),
);
