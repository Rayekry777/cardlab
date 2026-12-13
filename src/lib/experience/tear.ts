/**
 * Adapted from prism-holo-pack, SimpleMkt (MIT), fixed commit
 * 5a94862acf3c9dda65fcb928b57d31867312484f, src/main.js:450-656.
 * Geometry only: no upstream pack probabilities or brand assets are included.
 */
export const TEAR_SEGMENTS = 96;
const MIN_Y = 8;
const MAX_Y = 22;
export const clamp = (n: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, n));
const rand = (a: number, b: number): number => a + Math.random() * (b - a);
type Vertex = { x: number; y: number; base: number; tooth: number; lip: number; bend: number };
type Point = { x: number; y: number };
export interface CurlSlice {
  visible: boolean;
  clip: string;
  liningClip: string;
  lipClip: string;
  transform: string;
  shade: number;
}
export interface TearFrame {
  body: string;
  bodyBack: string;
  lip: string;
  mouth: string;
  tipX: number;
  tipY: number;
  slices: CurlSlice[];
}
const polygon = (points: Point[]): string =>
  `polygon(${points.map((p) => `${p.x.toFixed(3)}% ${p.y.toFixed(3)}%`).join(',')})`;
const mirrored = (points: Point[]): Point[] => points.map((p) => ({ x: 100 - p.x, y: p.y }));
const lipBand = (points: Point[], sign: number): Point[] => [
  ...points,
  ...points
    .slice()
    .reverse()
    .map((p) => ({ x: p.x, y: p.y + sign * ('lip' in p ? Number(p.lip) : 0.7) })),
];

export class TearGeometry {
  readonly vertices: Vertex[];
  readonly tightness = rand(0.7, 1.38);

  constructor() {
    const slope = rand(-5, 5);
    const arch = rand(-2.8, 2.8);
    const frequency = rand(1.6, 3.4);
    const phase = rand(0, Math.PI * 2);
    const amplitude = rand(0.3, 1.05);
    const start = rand(11.6, 14.2);
    let drift = 0;
    this.vertices = Array.from({ length: TEAR_SEGMENTS + 1 }, (_, i) => {
      const x = (i / TEAR_SEGMENTS) * 100;
      const nx = x / 50 - 1;
      drift = clamp(drift + rand(-0.24, 0.24), -2.1, 2.1);
      const base =
        start +
        slope * nx +
        arch * (1 - nx * nx) +
        amplitude * Math.sin(nx * frequency * Math.PI + phase) +
        drift;
      const tooth = rand(-0.4, 0.4) + (Math.random() < 0.14 ? rand(-1.15, 1.15) : 0);
      return {
        x,
        y: clamp(base, MIN_Y, MAX_Y) + tooth,
        base,
        tooth,
        lip: rand(0.36, 1.08),
        bend: 0,
      };
    });
  }

  yAt(x: number): number {
    const f = (clamp(x, 0, 100) / 100) * TEAR_SEGMENTS;
    const i = Math.min(TEAR_SEGMENTS - 1, Math.floor(f));
    return this.vertices[i].y + (this.vertices[i + 1].y - this.vertices[i].y) * (f - i);
  }

  steer(slope: number, progress: number, direction: number): void {
    const pivot = clamp(
      Math.round((direction > 0 ? progress : 1 - progress) * TEAR_SEGMENTS),
      0,
      TEAR_SEGMENTS,
    );
    for (let i = pivot + direction; i >= 0 && i <= TEAR_SEGMENTS; i += direction) {
      const vertex = this.vertices[i];
      vertex.bend =
        this.vertices[pivot].bend + (slope * (Math.abs(i - pivot) * 100)) / TEAR_SEGMENTS;
      vertex.y = clamp(vertex.base + vertex.bend, MIN_Y, MAX_Y) + vertex.tooth;
    }
  }

  frame(
    progress: number,
    direction: number,
    width: number,
    count: number,
    velocity: number,
    time: number,
  ): TearFrame {
    const p = clamp(progress, 0, 1);
    const tipX = direction > 0 ? p * 100 : 100 - p * 100;
    const tipY = this.yAt(tipX);
    const tip = { x: tipX, y: tipY };
    const torn = this.vertices.filter((v) => (direction > 0 ? v.x < tipX : v.x > tipX));
    const edge = direction > 0 ? [...torn, tip] : [tip, ...torn];
    // Rear foil bows away from the ripped print, closing smoothly at the moving notch.
    const rearEdge = edge
      .slice()
      .reverse()
      .map(({ x, y }) => {
        const distance = Math.abs(x - tipX) / 100;
        const bow = Math.sin(Math.PI * clamp(distance / Math.max(p, 0.001), 0, 1));
        return { x, y: y - Math.min(4, distance * 11) * (0.65 + bow * 0.65) };
      });
    const body =
      direction > 0
        ? [{ x: tipX, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, ...torn, tip]
        : [{ x: 0, y: 0 }, { x: tipX, y: 0 }, tip, ...torn, { x: 100, y: 100 }, { x: 0, y: 100 }];
    const sliceWidth = 100 / count;
    const activeSlice = clamp(
      Math.floor((direction > 0 ? tipX - 0.000001 : tipX) / sliceWidth),
      0,
      count - 1,
    );
    const slices: CurlSlice[] = Array.from({ length: count }, (_, i) => {
      const lo = direction > 0 ? i * sliceWidth : Math.max(i * sliceWidth, tipX);
      const hi = direction > 0 ? Math.min((i + 1) * sliceWidth, tipX) : (i + 1) * sliceWidth;
      const left = direction < 0 && lo === tipX ? lo : Math.max(0, lo - 0.25);
      const right = direction > 0 && hi === tipX ? hi : Math.min(100, hi + 0.25);
      const edge = [
        { x: left, y: this.yAt(left) },
        ...this.vertices.filter((v) => v.x > left && v.x < right),
        { x: right, y: this.yAt(right) },
      ];
      const flap = [{ x: left, y: 0 }, { x: right, y: 0 }, ...edge.slice().reverse()];
      return {
        visible: hi > lo,
        clip: polygon(flap),
        liningClip: polygon(mirrored(flap)),
        lipClip: polygon(lipBand(edge, -1)),
        transform: '',
        shade: 0,
      };
    });
    let matrixChain = '';
    let totalAngle = 0;
    const curl = (2.6 + 2.6 * p) * this.tightness;
    const flutter = Math.min(1, Math.abs(velocity) * 0.4) * 1.6;
    for (let n = 0, k = activeSlice; k >= 0 && k < count; n += 1, k -= direction) {
      const hinge = ((n ? (direction > 0 ? k + 1 : k) * sliceWidth : tipX) / 100) * width;
      const degY = direction * (curl * (0.4 + 0.3 * n) + Math.sin(time * 16 + n * 0.9) * flutter);
      totalAngle += degY;
      matrixChain += `translateX(${hinge.toFixed(2)}px) rotateY(${degY.toFixed(2)}deg) rotateZ(${(direction * 0.225 * n).toFixed(2)}deg) translateX(${(-hinge).toFixed(2)}px) `;
      slices[k].transform = matrixChain;
      slices[k].shade = Math.min(0.5, Math.abs(totalAngle) / 200);
    }
    return {
      body: polygon(body),
      bodyBack: polygon(mirrored(body)),
      lip: polygon(lipBand(edge, 1)),
      mouth: polygon([...edge, ...rearEdge]),
      tipX,
      tipY,
      slices,
    };
  }
}
