export const qualityNames = ['自动', '低', '中', '高', '极致'] as const;
export type Quality = 0 | 1 | 2 | 3 | 4;
export const quality = $state({
  choice: 0 as Quality,
  automatic: 3,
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
  quality.automatic = matchMedia('(pointer:coarse)').matches ? 2 : 3;
  let last = 0,
    frames = 0,
    slow = 0,
    good = 0,
    handle = 0;
  function sample(t: number) {
    let dt = t - last;
    last = t;
    if (!quality.choice && !document.hidden && dt > 0 && dt < 300) {
      frames++;
      if (dt > 23) slow++;
      if (frames >= 90) {
        if (slow > 18) {
          quality.automatic = Math.max(1, quality.automatic - 1);
          good = 0;
        } else if (slow < 3 && ++good >= 4) {
          quality.automatic = Math.min(4, quality.automatic + 1);
          good = 0;
        } else if (slow >= 3) good = 0;
        frames = slow = 0;
      }
    }
    handle = requestAnimationFrame(sample);
  }
  handle = requestAnimationFrame(sample);
  return () => cancelAnimationFrame(handle);
}
