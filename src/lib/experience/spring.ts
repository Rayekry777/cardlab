/**
 * Adapted from prism-holo-pack, SimpleMkt (MIT), fixed commit
 * 5a94862acf3c9dda65fcb928b57d31867312484f, src/main.js:355-381.
 * See THIRD_PARTY_NOTICES.md and LICENSES/prism-holo-pack/LICENSE.
 */
export class SpringValue {
  x: number;
  to: number;
  v = 0;
  private k = 0;
  private c = 0;

  constructor(initial = 0, response = 0.5, bounce = 0) {
    this.x = initial;
    this.to = initial;
    this.configure(response, bounce);
  }

  configure(response: number, bounce = 0): this {
    const omega = (2 * Math.PI) / Math.max(0.05, response);
    this.k = omega * omega;
    this.c = (4 * Math.PI * (1 - bounce)) / Math.max(0.05, response);
    return this;
  }

  step(dt: number): void {
    this.v += (this.k * (this.to - this.x) - this.c * this.v) * dt;
    this.x += this.v * dt;
  }

  reset(value = 0): void {
    this.x = this.to = value;
    this.v = 0;
  }

  get settled(): boolean {
    return Math.abs(this.to - this.x) < 0.001 && Math.abs(this.v) < 0.001;
  }
}

/** Keep the upstream 240 Hz integration bound; presentation time never changes results. */
export function stepSprings(springs: SpringValue[], elapsed: number): void {
  const dt = Math.min(0.05, Math.max(0, elapsed));
  const count = Math.max(1, Math.ceil(dt * 240));
  for (let i = 0; i < count; i += 1) {
    for (const spring of springs) spring.step(dt / count);
  }
}
