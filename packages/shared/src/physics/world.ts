import { type Vec3, vec3, copy } from '../math/vec3.ts';
import type { Brush, Plane } from './brush.ts';

/** Distance kept between a hull and any surface after a trace (GoldSrc DIST_EPSILON). */
export const DIST_EPSILON = 1 / 32;

export interface TraceResult {
  /** 0..1 portion of the move completed. */
  fraction: number;
  endPos: Vec3;
  /** Surface normal of the plane hit (zero if no hit). */
  normal: Vec3;
  startSolid: boolean;
  allSolid: boolean;
  /** Index into world.brushes, or -1. */
  brush: number;
}

export function createTrace(): TraceResult {
  return { fraction: 1, endPos: vec3(), normal: vec3(), startSolid: false, allSolid: false, brush: -1 };
}

const CELL = 256;
/**
 * Kept below 2^31: larger keys are stored as objects, and this runs for every cell of every trace. Cells 1024 apart
 * share a key, which only means a few more brushes to look at.
 */
const cellKey = (cx: number, cz: number) => ((cx & 1023) << 10) | (cz & 1023);

/**
 * Static collision world made of convex brushes, with a uniform XZ grid broadphase.
 * Traces sweep an axis-aligned box (mins/maxs relative to origin) from start to end.
 * Allocation-free per query.
 */
export class CollisionWorld {
  readonly brushes: Brush[];
  private readonly grid = new Map<number, number[]>();
  private readonly stamps: Uint32Array;
  private stamp = 0;

  constructor(brushes: Brush[]) {
    this.brushes = brushes;
    this.stamps = new Uint32Array(brushes.length);
    brushes.forEach((b, i) => {
      for (let cx = Math.floor(b.min.x / CELL); cx <= Math.floor(b.max.x / CELL); cx++) {
        for (let cz = Math.floor(b.min.z / CELL); cz <= Math.floor(b.max.z / CELL); cz++) {
          const k = cellKey(cx, cz);
          let list = this.grid.get(k);
          if (!list) this.grid.set(k, (list = []));
          list.push(i);
        }
      }
    });
  }

  /** Sweep box [mins,maxs] from start to end. Writes into and returns `out`. A box without size is a line of sight or a shot, and passes through glass. */
  trace(start: Vec3, end: Vec3, mins: Vec3, maxs: Vec3, out: TraceResult): TraceResult {
    out.fraction = 1;
    out.startSolid = false;
    out.allSolid = false;
    out.brush = -1;
    out.normal.x = out.normal.y = out.normal.z = 0;

    const bx0 = Math.min(start.x, end.x) + mins.x - 1, bx1 = Math.max(start.x, end.x) + maxs.x + 1;
    const by0 = Math.min(start.y, end.y) + mins.y - 1, by1 = Math.max(start.y, end.y) + maxs.y + 1;
    const bz0 = Math.min(start.z, end.z) + mins.z - 1, bz1 = Math.max(start.z, end.z) + maxs.z + 1;

    const line = mins.x === maxs.x;
    const stamp = ++this.stamp;
    if (stamp === 0xffffffff) { this.stamps.fill(0); this.stamp = 1; }
    const cx0 = Math.floor(bx0 / CELL), cx1 = Math.floor(bx1 / CELL);
    const cz0 = Math.floor(bz0 / CELL), cz1 = Math.floor(bz1 / CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const list = this.grid.get(cellKey(cx, cz));
        if (!list) continue;
        for (let li = 0; li < list.length; li++) {
          const bi = list[li];
          if (this.stamps[bi] === this.stamp) continue;
          this.stamps[bi] = this.stamp;
          const b = this.brushes[bi];
          if (line && b.pane) continue;
          if (b.max.x < bx0 || b.min.x > bx1 || b.max.y < by0 || b.min.y > by1 || b.max.z < bz0 || b.min.z > bz1) continue;
          clipBoxToBrush(start, end, mins, maxs, b.planes, bi, out);
          if (out.allSolid) break;
        }
      }
    }

    if (out.fraction === 1) {
      copy(out.endPos, end);
    } else {
      out.endPos.x = start.x + (end.x - start.x) * out.fraction;
      out.endPos.y = start.y + (end.y - start.y) * out.fraction;
      out.endPos.z = start.z + (end.z - start.z) * out.fraction;
    }
    return out;
  }

  /** True if a box at `pos` overlaps any brush. */
  testPosition(pos: Vec3, mins: Vec3, maxs: Vec3, scratch: TraceResult): boolean {
    this.trace(pos, pos, mins, maxs, scratch);
    return scratch.startSolid;
  }
}

/** Swept-box vs convex brush clip (Quake 3 CM_TraceThroughBrush formulation). */
function clipBoxToBrush(start: Vec3, end: Vec3, mins: Vec3, maxs: Vec3, planes: Plane[], bi: number, tr: TraceResult): void {
  let enterFrac = -1;
  let leaveFrac = 1;
  let startOut = false;
  let getOut = false;
  let clip: Plane | null = null;

  for (let i = 0; i < planes.length; i++) {
    const p = planes[i];
    const n = p.n;
    // Push the plane out by the box's support point in -n direction.
    const ox = n.x < 0 ? maxs.x : mins.x;
    const oy = n.y < 0 ? maxs.y : mins.y;
    const oz = n.z < 0 ? maxs.z : mins.z;
    const dist = p.d - (n.x * ox + n.y * oy + n.z * oz);
    const d1 = n.x * start.x + n.y * start.y + n.z * start.z - dist;
    const d2 = n.x * end.x + n.y * end.y + n.z * end.z - dist;

    if (d2 > 0) getOut = true;
    if (d1 > 0) startOut = true;

    // Completely in front of this plane: no contact with the brush.
    if (d1 > 0 && (d2 >= DIST_EPSILON || d2 >= d1)) return;
    // Completely behind: this plane does not clip.
    if (d1 <= 0 && d2 <= 0) continue;

    if (d1 > d2) {
      // Entering.
      let f = (d1 - DIST_EPSILON) / (d1 - d2);
      if (f < 0) f = 0;
      if (f > enterFrac) { enterFrac = f; clip = p; }
    } else {
      // Leaving.
      let f = (d1 + DIST_EPSILON) / (d1 - d2);
      if (f > 1) f = 1;
      if (f < leaveFrac) leaveFrac = f;
    }
  }

  if (!startOut) {
    tr.startSolid = true;
    tr.brush = bi;
    if (!getOut) {
      tr.allSolid = true;
      tr.fraction = 0;
    }
    return;
  }

  if (enterFrac < leaveFrac && enterFrac > -1 && enterFrac < tr.fraction && clip) {
    tr.fraction = enterFrac < 0 ? 0 : enterFrac;
    copy(tr.normal, clip.n);
    tr.brush = bi;
  }
}
