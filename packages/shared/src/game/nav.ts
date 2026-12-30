import { type Vec3, vec3 } from '../math/vec3.ts';
import { type CollisionWorld, createTrace } from '../physics/world.ts';
import { STAND_MINS, STAND_MAXS } from '../movement/pmove.ts';

const STEP = 32;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/**
 * Walkable grid built once per map by flood-filling from a spawn with the
 * player hull, plus A* over it. A cell holds one node per floor, so paths can
 * run over a bridge and under it.
 */
export class NavGrid {
  private readonly index = new Map<number, number[]>();
  private readonly pos: Vec3[] = [];
  private readonly links: number[][] = [];
  /** Extra cost near walls, so paths keep to the middle of corridors. */
  private readonly cost: number[] = [];
  private readonly tr = createTrace();
  private readonly g: Float32Array;
  private readonly from: Int32Array;
  private readonly seen: Uint32Array;
  private readonly closed: Uint32Array;
  private stamp = 0;
  private readonly world: CollisionWorld;

  constructor(world: CollisionWorld, seeds: Vec3[]) {
    this.world = world;
    const queue: number[] = [];
    for (const s of seeds) {
      const n = this.add(Math.round(s.x / STEP), Math.round(s.z / STEP), s.y);
      if (n >= 0) queue.push(n);
    }
    for (let q = 0; q < queue.length; q++) {
      const a = queue[q], p = this.pos[a];
      const cx = Math.round(p.x / STEP), cz = Math.round(p.z / STEP);
      for (const [dx, dz] of DIRS) {
        const before = this.pos.length, n = this.add(cx + dx, cz + dz, p.y);
        if (n < 0) continue;
        if (n === before) queue.push(n);
        if (this.canStep(p, this.pos[n])) this.links[a].push(n);
      }
    }
    for (let i = 0; i < this.pos.length; i++) this.cost[i] = this.links[i].length < 8 ? 1.9 : 1;
    this.g = new Float32Array(this.pos.length);
    this.from = new Int32Array(this.pos.length);
    this.seen = new Uint32Array(this.pos.length);
    this.closed = new Uint32Array(this.pos.length);
  }

  get size(): number { return this.pos.length; }
  /** Every spot where somebody can stand. */
  get spots(): readonly Vec3[] { return this.pos; }

  /** Node on the floor below (cx, y, cz), made if there is none yet; -1 where nobody can stand. */
  private add(cx: number, cz: number, y: number): number {
    const a = vec3(cx * STEP, y + 20, cz * STEP), b = vec3(cx * STEP, y - 150, cz * STEP);
    this.world.trace(a, b, STAND_MINS, STAND_MAXS, this.tr);
    if (this.tr.startSolid || this.tr.fraction === 1 || this.tr.normal.y < 0.7) return -1;
    const at = this.tr.endPos.y, k = key(cx, cz), here = this.index.get(k), old = here?.find((i) => Math.abs(this.pos[i].y - at) < 6);
    if (old !== undefined) return old;
    const n = this.pos.length;
    this.pos.push(vec3(a.x, at, a.z));
    this.links.push([]);
    if (here) here.push(n); else this.index.set(k, [n]);
    return n;
  }

  private canStep(a: Vec3, b: Vec3): boolean {
    if (b.y - a.y > 34) return false; // ramps rise at most ~1:1; ledges above step height are not climbable
    const y = Math.max(a.y, b.y) + 1;
    this.world.trace(vec3(a.x, y, a.z), vec3(b.x, y, b.z), STAND_MINS, STAND_MAXS, this.tr);
    if (this.tr.fraction < 1) return false;
    if (b.y - a.y <= 18) return true;
    // A rise over 18 must be a slope: check the midpoint height.
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    this.world.trace(vec3(mx, y + 2, mz), vec3(mx, a.y - 4, mz), STAND_MINS, STAND_MAXS, this.tr);
    return this.tr.endPos.y - a.y <= 26 && this.tr.endPos.y > a.y + 4;
  }

  nearest(p: Vec3): number {
    const cx = Math.round(p.x / STEP), cz = Math.round(p.z / STEP);
    for (let r = 0; r < 8; r++) {
      let best = -1, bd = Infinity;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          for (const n of this.index.get(key(cx + dx, cz + dz)) ?? []) {
          const q = this.pos[n], d = Math.hypot(q.x - p.x, q.z - p.z) + Math.abs(q.y - p.y) * 2;
          if (d < bd) { bd = d; best = n; }
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** Smoothed waypoints from a to b, or null. `noise` perturbs costs so bots take different routes. */
  path(a: Vec3, b: Vec3, noise?: (cell: number) => number): Vec3[] | null {
    const s = this.nearest(a), e = this.nearest(b);
    if (s < 0 || e < 0) return null;
    const st = ++this.stamp, end = this.pos[e];
    const heap = new Heap();
    this.g[s] = 0; this.from[s] = -1; this.seen[s] = st;
    heap.push(s, 0);
    while (heap.size) {
      const n = heap.pop();
      if (n === e) break;
      if (this.closed[n] === st) continue;
      this.closed[n] = st;
      const p = this.pos[n];
      for (const m of this.links[n]) {
        if (this.closed[m] === st) continue;
        const q = this.pos[m];
        const g = this.g[n] + Math.hypot(q.x - p.x, q.z - p.z) * this.cost[m] * (noise ? noise(m) : 1);
        if (this.seen[m] === st && g >= this.g[m]) continue;
        this.seen[m] = st; this.g[m] = g; this.from[m] = n;
        heap.push(m, g + Math.hypot(end.x - q.x, end.z - q.z));
      }
    }
    if (this.seen[e] !== st) return null;
    const cells: Vec3[] = [];
    for (let n = e; n >= 0; n = this.from[n]) cells.push(this.pos[n]);
    cells.reverse();
    // String pulling: keep only the corners.
    const out: Vec3[] = [];
    let i = 0;
    while (i < cells.length - 1) {
      let j = Math.min(cells.length - 1, i + 24);
      while (j > i + 1 && !this.clear(cells[i], cells[j])) j--;
      out.push(cells[j]);
      i = j;
    }
    return out.length ? out : [end];
  }

  /** Straight walk between two cells on level ground, with some clearance. */
  private clear(a: Vec3, b: Vec3): boolean {
    if (Math.abs(a.y - b.y) > 1) return false;
    const y = a.y + 1;
    this.world.trace(vec3(a.x, y, a.z), vec3(b.x, y, b.z), MINS, MAXS, this.tr);
    if (this.tr.fraction < 1 || this.tr.startSolid) return false;
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / STEP);
    for (let k = 1; k < steps; k++) {
      const n = this.index.get(key(Math.round((a.x + ((b.x - a.x) * k) / steps) / STEP), Math.round((a.z + ((b.z - a.z) * k) / steps) / STEP)));
      if (!n?.some((i) => Math.abs(this.pos[i].y - a.y) <= 1)) return false;
    }
    return true;
  }
}

const MINS = vec3(-20, 0, -20), MAXS = vec3(20, 72, 20);
const key = (cx: number, cz: number) => (cx + 4096) * 8192 + cz + 4096;

class Heap {
  private readonly k: number[] = [];
  private readonly v: number[] = [];
  get size(): number { return this.k.length; }
  push(v: number, k: number): void {
    let i = this.k.length;
    this.k.push(k); this.v.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.k[p] <= k) break;
      this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p;
    }
    this.k[i] = k; this.v[i] = v;
  }
  pop(): number {
    const top = this.v[0], k = this.k.pop()!, v = this.v.pop()!;
    const n = this.k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && this.k[c + 1] < this.k[c]) c++;
        if (this.k[c] >= k) break;
        this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c;
      }
      this.k[i] = k; this.v[i] = v;
    }
    return top;
  }
}
