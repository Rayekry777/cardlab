/**
 * Filtered foil crackle and velocity response adapted from SimpleMkt's
 * prism-holo-pack src/sound.js at 5a94862acf3c9dda65fcb928b57d31867312484f.
 * MIT; see LICENSES/prism-holo-pack/LICENSE. No external audio is requested.
 */
export function createExperienceAudio() {
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let noise: AudioBuffer | null = null;
  let rip: AudioBufferSourceNode | null = null;
  let ripGain: GainNode | null = null;
  let ripBand: BiquadFilterNode | null = null;
  let muted = false;
  let disposed = false;
  const voices = new Set<AudioScheduledSourceNode>();

  function unlock(): void {
    if (disposed) return;
    try {
      if (!context) {
        context = new AudioContext({ latencyHint: 'interactive' });
        master = context.createGain();
        master.gain.value = muted ? 0 : 0.48;
        const compressor = context.createDynamicsCompressor();
        compressor.threshold.value = -12;
        master.connect(compressor).connect(context.destination);
        noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
        const data = noise.getChannelData(0);
        for (let n = 0; n < 880; n += 1) {
          const offset = Math.floor(Math.random() * (data.length - 380));
          const amplitude = Math.pow(Math.random(), 2.9) * (Math.random() < 0.5 ? -1 : 1);
          const span = 28 + Math.floor(Math.random() * 240);
          for (let i = 0; i < span; i += 1)
            data[offset + i] += amplitude * (Math.random() * 2 - 1) * Math.exp((-i / span) * 4.8);
        }
        rip = context.createBufferSource();
        rip.buffer = noise;
        rip.loop = true;
        ripBand = context.createBiquadFilter();
        ripBand.type = 'bandpass';
        ripBand.Q.value = 0.65;
        ripGain = context.createGain();
        ripGain.gain.value = 0;
        rip.connect(ripBand).connect(ripGain).connect(master);
        rip.start();
      }
      if (context.state === 'suspended') void context.resume().catch(() => {});
    } catch {
      // The entire experience remains operable when audio is unavailable.
    }
  }

  function crackle(gain = 0.24, duration = 0.1, pan = 0, frequency = 2600): void {
    unlock();
    if (!context || !master || !noise || disposed) return;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const volume = context.createGain();
    const panner = context.createStereoPanner();
    const now = context.currentTime;
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    volume.gain.setValueAtTime(Math.max(0.0001, gain), now);
    volume.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    source.connect(filter).connect(volume).connect(panner).connect(master);
    voices.add(source);
    source.onended = () => {
      voices.delete(source);
      source.disconnect();
      filter.disconnect();
      volume.disconnect();
      panner.disconnect();
    };
    source.start(now, Math.random());
    source.stop(now + duration + 0.02);
  }

  function tone(
    frequency: number,
    level: number,
    duration: number,
    delay = 0,
    endHz = frequency,
  ): void {
    if (!context || !master || disposed) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = context.currentTime + delay;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(endHz, start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(level, start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain).connect(master);
    voices.add(oscillator);
    oscillator.onended = () => {
      voices.delete(oscillator);
      oscillator.disconnect();
      gain.disconnect();
    };
    oscillator.start(start);
    oscillator.stop(start + duration + 0.01);
  }

  return {
    unlock,
    grab: () => crackle(0.28, 0.09),
    shake: () => crackle(0.25, 0.2),
    burst(): void {
      crackle(0.29, 0.1, 0, 3500);
      crackle(0.19, 0.15, 0, 780);
      tone(320, 0.048, 0.07, 0, 87);
    },
    land(index: number, count: number): void {
      const pan = count > 1 ? index / (count - 1) - 0.5 : 0;
      crackle(0.12, 0.055, pan, 1480 + index * 105);
      tone(162 - index * 10, 0.03 + index * 0.004, 0.057, 0, 72);
    },
    flip(index: number, count: number, surface: 'paper' | 'foil' | 'limited' = 'paper'): void {
      const pan = count > 1 ? (0.5 - index / (count - 1)) * 1.3 : 0;
      crackle(surface === 'paper' ? 0.18 : 0.24, 0.095, pan);
      if (surface === 'paper') return;
      tone(659, 0.042, 0.21);
      tone(988, 0.024, 0.28, 0.035);
      if (surface === 'limited') tone(1319, 0.022, 0.38, 0.08);
    },
    setRip(intensity: number): void {
      if (!context || !ripGain || !ripBand || !rip || disposed) return;
      const v = Math.min(1, Math.max(0, intensity));
      ripGain.gain.setTargetAtTime(Math.pow(v, 0.8) * 0.16, context.currentTime, v ? 0.008 : 0.048);
      ripBand.frequency.setTargetAtTime(1750 + 2100 * v, context.currentTime, 0.02);
      rip.playbackRate.setTargetAtTime(0.72 + 0.82 * v, context.currentTime, 0.02);
    },
    setMuted(value: boolean): void {
      muted = value;
      if (context && master)
        master.gain.setTargetAtTime(value ? 0 : 0.48, context.currentTime, 0.015);
    },
    dispose(): void {
      disposed = true;
      for (const voice of voices) {
        try {
          voice.stop();
        } catch {
          /* Already ended. */
        }
      }
      voices.clear();
      try {
        rip?.stop();
      } catch {
        /* Audio may never have started. */
      }
      rip?.disconnect();
      ripGain?.disconnect();
      ripBand?.disconnect();
      master?.disconnect();
      if (context) void context.close().catch(() => {});
      context = null;
    },
  };
}
