export const qualityNames = ['自动', '低', '中', '高', '极致'] as const;
export type Quality = 0 | 1 | 2 | 3 | 4;
export const quality = $state({
  choice: 0 as Quality,
  automatic: 3,
  // Automatic resource pressure may disable WebGL, but keep the animated
  // compact storm. Manual low and the accessibility modes remain static.
  get skyLevel() {
    return this.choice || Math.max(2, this.automatic);
  },
  get level() {
    return this.choice || this.automatic;
  },
});
export function setQuality(q: number) {
  if (!Number.isInteger(q) || q < 0 || q > 4) return;
  quality.choice = q as Quality;
  try {
    localStorage.setItem('cardlab:quality', String(q));
  } catch {
    /* session only */
  }
}
export function monitorQuality() {
  try {
    setQuality(Number(localStorage.getItem('cardlab:quality') ?? 0));
  } catch {
    /* session only */
  }
  const touch = matchMedia('(pointer:coarse)').matches;
  quality.automatic = touch ? 2 : 3;
  const limit = touch ? 33.3 : 20;
  let last = 0,
    frames = 0,
    slow = 0,
    good = 0,
    handle = 0,
    recoverAfter = 0;
  function sample(t: number) {
    const dt = t - last;
    if (quality.choice || document.hidden) {
      last = frames = slow = good = 0;
    } else {
      if (last && dt > 0) {
        frames++;
        if (dt > limit) slow++;
        // Five misses in a 90-frame window put the 95th percentile over
        // budget. Decrease early, then require sustained headroom to return.
        if (slow >= 5) {
          quality.automatic = Math.max(1, quality.automatic - 1);
          recoverAfter = t + 12000;
          good = frames = slow = 0;
        } else if (frames === 90) {
          good = slow <= 1 ? good + 1 : 0;
          if (
            good >= 8 &&
            t >= recoverAfter &&
            !document.querySelector('.experience[data-storm],dialog.replay[open]')
          ) {
            quality.automatic = Math.min(4, quality.automatic + 1);
            good = 0;
          }
          frames = slow = 0;
        }
      }
      last = t;
    }
    handle = requestAnimationFrame(sample);
  }
  handle = requestAnimationFrame(sample);
  return () => cancelAnimationFrame(handle);
}
