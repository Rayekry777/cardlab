/**
 * Foil grains adapted from SimpleMkt's prism-holo-pack sound.js (MIT, see
 * LICENSES/prism-holo-pack/LICENSE). The storm field recordings are original
 * Sound effects. Only local assets are used, and no draw state enters the mix.
 */
import { contactSeconds, shots } from './reveal-director';

type Scene = 'off' | 'sealed' | 'tearing' | 'releasing' | 'waiting' | 'settled';
type Sample = 'wind' | 'clap';
const clips = new Map<Sample, Promise<ArrayBuffer>>();
const decoded = new Map<Sample, Promise<AudioBuffer>>();
function fetchClip(key: Sample) {
  let pending = clips.get(key);
  if (!pending) {
    pending = fetch('/audio/storm-' + key + '.mp3').then((r) => {
      if (!r.ok) throw new Error('Missing storm effect');
      return r.arrayBuffer();
    });
    clips.set(key, pending);
    void pending.catch(() => clips.delete(key));
  }
  return pending;
}
function decode(key: Sample, ctx: AudioContext) {
  let job = decoded.get(key);
  if (!job) {
    job = fetchClip(key).then((data) => ctx.decodeAudioData(data.slice(0)));
    decoded.set(key, job);
    void job.catch(() => decoded.delete(key));
  }
  return job;
}
const clamp = (n: number) => Math.max(0, Math.min(1, n));

export function createExperienceAudio() {
  let context: AudioContext | undefined, master: GainNode | undefined;
  let muted = false,
    disposed = false,
    scene: Scene = 'off';
  let grains: AudioBuffer | undefined,
    air: AudioBuffer | undefined,
    thunder: AudioBuffer | undefined,
    wind: AudioBuffer | undefined;
  let breeze: AudioBufferSourceNode | undefined, breezeGain: GainNode | undefined;
  let rip: AudioBufferSourceNode | undefined,
    ripBand: BiquadFilterNode | undefined,
    ripGain: GainNode | undefined,
    ripPan: StereoPannerNode | undefined;
  let lastTick = 0,
    lastTear = 0;
  // The gain before each panner lets us retire even a scheduled voice without
  // chopping the waveform, or muting a new voice on the same output.
  const voices = new Map<AudioScheduledSourceNode, GainNode>();
  let pressure = 0;
  const storm = new Set<AudioScheduledSourceNode>();
  function track(source: AudioScheduledSourceNode, nodes: AudioNode[], weather = false) {
    voices.set(
      source,
      nodes.find((n): n is GainNode => n instanceof GainNode)!,
    );
    if (weather) storm.add(source);
    source.onended = () => {
      voices.delete(source);
      storm.delete(source);
      source.disconnect();
      for (const n of nodes) n.disconnect();
    };
  }
  function fade(source: AudioScheduledSourceNode, seconds: number) {
    const param = voices.get(source)?.gain;
    if (!context || !param) return;
    const t = context.currentTime;
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t);
    else {
      const value = param.value;
      param.cancelScheduledValues(t);
      param.setValueAtTime(value, t);
    }
    param.linearRampToValueAtTime(0, t + seconds);
    source.stop(t + seconds + 0.004);
    voices.delete(source);
    storm.delete(source);
  }
  function stopStorm() {
    for (const voice of storm) fade(voice, 0.09);
  }
  function stopAll(seconds = 0.12) {
    for (const voice of voices.keys()) fade(voice, seconds);
    lastTear = pressure = 0;
    breeze = undefined;
    breezeGain = undefined;
    rip = undefined;
    ripGain = undefined;
    ripBand = undefined;
    ripPan = undefined;
  }
  function updateWind() {
    if (!context || !master || muted || disposed || !wind || scene === 'off') return;
    const ctx = context;
    if (!breeze) {
      breeze = ctx.createBufferSource();
      breeze.buffer = wind;
      breeze.loop = true;
      breezeGain = ctx.createGain();
      breezeGain.gain.value = 0;
      breeze.connect(breezeGain).connect(master);
      track(breeze, [breezeGain]);
      breeze.start(ctx.currentTime, (performance.now() / 1000) % wind.duration);
    }
    const level = {
      sealed: 0.125,
      tearing: 0.145 + pressure * 0.165,
      releasing: 0.195,
      waiting: 0.139,
      settled: 0.072,
    }[scene];
    const now = ctx.currentTime;
    breezeGain!.gain.setTargetAtTime(level, now, scene === 'tearing' ? 0.18 : 0.38);
    breeze.playbackRate.setTargetAtTime(
      scene === 'tearing' ? 0.92 + 0.16 * pressure : 0.92,
      now,
      0.32,
    );
  }
  function warmWeather() {
    if (muted || disposed || scene === 'off') return;
    if (!context) {
      void fetchClip('wind');
      void fetchClip('clap');
      return;
    }
    if (!wind)
      void decode('wind', context)
        .then((b) => {
          if (!disposed && !wind) {
            wind = b;
            updateWind();
          }
        })
        .catch(() => {});
    if (!thunder)
      void decode('clap', context)
        .then((b) => {
          if (!disposed) thunder = b;
        })
        .catch(() => {});
  }
  function setScene(next: Scene) {
    if (disposed) return;
    scene = next;
    if (scene === 'off') {
      stopAll();
      return;
    }
    if (next !== 'tearing') pressure = 0;
    warmWeather();
    updateWind();
  }
  function unlock() {
    if (disposed || muted) return;
    try {
      if (!context) {
        const ctx = new AudioContext({ latencyHint: 'interactive' });
        if (!ctx.createStereoPanner) {
          void ctx.close();
          return;
        }
        context = ctx;
        master = ctx.createGain();
        master.gain.value = 0.74;
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -9;
        limiter.knee.value = 6;
        limiter.ratio.value = 8;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.17;
        master.connect(limiter).connect(ctx.destination);
        grains = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const data = grains.getChannelData(0);
        for (let n = 0; n < 1040; n++) {
          const offset = Math.floor(Math.random() * (data.length - 380));
          const amplitude = Math.pow(Math.random(), 2.45) * (Math.random() < 0.5 ? -1 : 1);
          const span = 29 + Math.floor(Math.random() * 226);
          for (let i = 0; i < span; i++)
            data[offset + i] += amplitude * (Math.random() * 2 - 1) * Math.exp((-i / span) * 4.8);
        }
        air = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const noise = air.getChannelData(0);
        for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
      }
      warmWeather();
      if (context.state === 'suspended') void context.resume().catch(() => {});
      if (!breeze) updateWind();
    } catch {
      // No audio API, or the host requires another activation. Never block input.
    }
  }

  // Each sound is gated in the audio clock, independent of animation frame rate.
  function sweep(
    buffer: AudioBuffer | undefined,
    volume: number,
    length: number,
    from: number,
    to: number,
    pan = 0,
    endPan = pan,
    delay = 0,
    attack = 0.006,
    weather = false,
  ) {
    if (!context || !master || !buffer || muted || disposed) return;
    const ctx = context,
      start = ctx.currentTime + delay,
      end = start + length;
    const voice = ctx.createBufferSource(),
      band = ctx.createBiquadFilter(),
      level = ctx.createGain(),
      stereo = ctx.createStereoPanner();
    voice.buffer = buffer;
    band.type = 'bandpass';
    band.frequency.setValueAtTime(from, start);
    band.frequency.exponentialRampToValueAtTime(to, end);
    band.Q.value = 1.3;
    stereo.pan.setValueAtTime(pan, start);
    stereo.pan.linearRampToValueAtTime(endPan, end);
    level.gain.setValueAtTime(0.00001, start);
    level.gain.linearRampToValueAtTime(volume, start + attack);
    level.gain.exponentialRampToValueAtTime(0.00001, end);
    voice.connect(band).connect(level).connect(stereo).connect(master);
    track(voice, [band, level, stereo], weather);
    voice.start(start, Math.random() * 0.23);
    voice.stop(end);
  }
  function knock(
    from: number,
    to: number,
    volume: number,
    duration: number,
    delay = 0,
    weather = false,
  ) {
    if (!context || !master || disposed || muted) return;
    const ctx = context,
      t = ctx.currentTime + delay,
      oscillator = ctx.createOscillator(),
      level = ctx.createGain();
    oscillator.frequency.setValueAtTime(from, t);
    oscillator.frequency.exponentialRampToValueAtTime(to, t + duration * 0.68);
    level.gain.setValueAtTime(0.00001, t);
    level.gain.linearRampToValueAtTime(volume, t + 0.005);
    level.gain.exponentialRampToValueAtTime(0.00001, t + duration);
    oscillator.connect(level).connect(master);
    track(oscillator, [level], weather);
    oscillator.start(t);
    oscillator.stop(t + duration);
  }
  function strike(tier: number, x = 0.5) {
    if (muted || !master || !context || disposed || scene === 'off') return;
    const ctx = context;
    const far = tier < 0,
      tear = tier === 0;
    const delay = far ? 0 : contactSeconds(tier);
    const now = ctx.currentTime,
      start = now + delay;
    const pan = (clamp(x) - 0.5) * 1.45;
    // Let the sound travel with the camera. Only the torn seal gets a close
    // crack. Closer views of the cards use progressively earlier, brighter
    // sections of the roll, leaving the first tier as paper and moving air.
    const size = tear ? 0.49 : far ? 0.095 : [0, 0.12, 0.28, 0.4, 0.53][tier];
    const duration = tear ? 2.36 : far ? 1.55 : [0, 0.58, 1.32, 1.86, 2.47][tier];
    if (!far) {
      sweep(air, 0.29 * size, delay + 0.44, 290, 1340, pan * 0.8, 0, 0, delay * 0.85, true);
      sweep(grains, 0.31 * size, delay + 0.15, 1840, 5200, pan - 0.1, pan, 0, delay * 0.63, true);
      knock(tear ? 107 : 85, 39, 0.27 * size, 0.59, delay, true);
      if (tear) {
        for (const side of [-1, 1])
          sweep(air, 0.113, 0.91, 410, 1750, 0, side * 0.81, delay * 0.75, 0.255, true);
      } else {
        // Follow the arrival of the print, then its quieter retreat.
        sweep(air, 0.1, 0.57, 980, 340, pan, 0, delay, 0.093, true);
        if (tier > 1)
          sweep(air, 0.058, 0.48, 710, 240, 0, pan, shots[tier].duration * 0.00069, 0.087, true);
      }
    }
    if (!thunder || tier === 1) return;
    const clap = ctx.createBufferSource(),
      low = ctx.createBiquadFilter(),
      level = ctx.createGain(),
      stereo = ctx.createStereoPanner();
    clap.buffer = thunder;
    clap.playbackRate.value = far ? 0.73 : tear ? 0.93 : 0.82 + tier * 0.028;
    low.type = 'lowpass';
    low.frequency.setValueAtTime(far ? 210 : tear ? 2300 : [0, 0, 550, 1100, 1900][tier], start);
    low.frequency.exponentialRampToValueAtTime(far ? 105 : 215, start + duration * 0.75);
    level.gain.setValueAtTime(0.0001, start);
    level.gain.linearRampToValueAtTime(size, start + (far ? 0.23 : tear ? 0.026 : 0.105));
    level.gain.setValueAtTime(size, start + duration * 0.32);
    level.gain.linearRampToValueAtTime(size * 0.21, start + duration * 0.74);
    level.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    stereo.pan.setValueAtTime(far ? -0.37 : pan, start);
    stereo.pan.linearRampToValueAtTime(far ? 0.25 : -pan * 0.48, start + duration);
    clap.connect(low).connect(level).connect(stereo).connect(master);
    track(clap, [low, level, stereo], true);
    clap.start(start, far ? 0.84 : tear ? 0.035 : [0, 0, 0.42, 0.19, 0.062][tier]);
    clap.stop(start + duration);
  }
  function setRip(intensity: number, progress = 0, x = 0.5) {
    if (!context || !master || !grains || muted || disposed || scene === 'off') return;
    const ctx = context,
      now = ctx.currentTime;
    if (scene === 'tearing' && progress > 0 && Math.abs(progress - pressure) > 0.025) {
      pressure = progress;
      updateWind();
    }
    const v = clamp(intensity);
    if (!rip) {
      if (!v) return;
      rip = ctx.createBufferSource();
      rip.buffer = grains;
      rip.loop = true;
      ripGain = ctx.createGain();
      ripGain.gain.value = 0;
      ripBand = ctx.createBiquadFilter();
      ripBand.type = 'bandpass';
      ripBand.Q.value = 0.74;
      ripPan = ctx.createStereoPanner();
      rip.connect(ripBand).connect(ripGain).connect(ripPan).connect(master);
      track(rip, [ripGain, ripBand, ripPan]);
      rip.start();
    }
    if (!v && !lastTear) return;
    lastTear = v;
    const pan = (clamp(x) - 0.5) * 1.35;
    ripGain!.gain.setTargetAtTime(v ** 0.72 * 0.35, now, v ? 0.019 : 0.062);
    ripBand!.frequency.setTargetAtTime(920 + 2200 * v + 980 * progress, now, 0.02);
    ripPan!.pan.setTargetAtTime(pan, now, 0.014);
    rip.playbackRate.setTargetAtTime(0.64 + 0.85 * v, now, 0.02);
    if (v > 0.12 && progress > 0.12 && now - lastTick > 0.078) {
      sweep(grains, 0.14 + 0.19 * progress, 0.13, 3000, 5100, pan);
      lastTick = now;
    }
  }
  return {
    unlock,
    strike,
    stopStorm,
    setScene,
    setRip,
    grab: () => sweep(grains, 0.49, 0.19, 1800, 900, 0, 0, 0, 0.019),
    shake: () => sweep(grains, 0.51, 0.28, 2400, 950, -0.32, 0.32),
    burst() {
      sweep(grains, 0.59, 0.35, 2950, 670, -0.45, 0.52, 0, 0.046);
      knock(192, 84, 0.061, 0.173, 0.043);
    },
    land(index: number, count: number) {
      const pan = count > 1 ? 0.65 - (index / (count - 1)) * 1.3 : 0;
      sweep(grains, 0.48, 0.097, 2350, 1120, pan);
      knock(185 - index * 11, 86, 0.066, 0.152);
    },
    flip(index: number, count: number) {
      const pan = count > 1 ? 0.64 - (index / (count - 1)) * 1.28 : 0;
      sweep(air, 0.108, 0.29, 1250, 390, pan, pan * 0.33, 0, 0.044);
      sweep(grains, 0.26, 0.124, 1950, 960, pan);
    },
    setMuted(value: boolean) {
      const changed = muted !== value;
      muted = value;
      if (value) stopAll(0.014);
      if (master && context)
        master.gain.setTargetAtTime(value ? 0 : 0.74, context.currentTime, 0.012);
      if (changed && !value && scene !== 'off') unlock();
    },
    dispose() {
      disposed = true;
      stopAll(0.145);
      const ctx = context;
      if (ctx) setTimeout(() => void ctx.close().catch(() => {}), 170);
      context = undefined;
    },
  };
}
