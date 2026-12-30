import { type Vec3, vec3 } from '../math/vec3.ts';
import { type Brush, convexBrush, cylinderBrush, prismBrush } from '../physics/brush.ts';

/**
 * Office furniture. The map owns place and collision, simple shapes that follow the real ones closely; the client draws
 * the rest (render/decor-office.ts). A piece looks along its local +Z; `yaw` turns it like everything else on a map.
 */
export type PieceKind = 'chair' | 'cafeChair' | 'pod' | 'eight' | 'roundTable' | 'meetingTable' | 'tree' | 'fins' | 'bench' | 'arch' | 'sculpture' | 'balls' | 'counter' | 'shelf' | 'pot' | 'window' | 'door';
export interface Piece { kind: PieceKind; x: number; z: number; yaw: number; /** Length of a counter, width of a window or door, number of planters between fins, seats on each side of a desk row. */ n?: number }

/** Heights and radii that the client needs as well. */
export const DESK = { top: 36, split: 58, seat: 72, depth: 88 } as const;
export const deskLength = (p: Piece): number => (p.n ?? 3) * DESK.seat + 8;
/** Windows and doorways in the thin walls of the cabins. `round` is the radius of a window's corners. */
export const WALL = { thick: 14, sill: 34, top: 152, round: 26, door: 124 } as const;
/** Desk like a lying 8, `a` from its crossing to either tip. Its partition follows the curve, the table runs round the outside, and each loop has a way in at the back. */
export const EIGHT = { a: 400, wall: 6, depth: 66, gap: [0.485, 0.745], seats: [-1.02, -0.7, -0.36, 0, 0.3, 1.04] } as const;
/** The two parts of a loop between the crossing and the way in. */
export const EIGHT_PARTS: readonly (readonly [number, number])[] = [[-Math.PI / 2, EIGHT.gap[0]], [EIGHT.gap[1], Math.PI / 2]];
/** Point of the curve and the way out from it. `s` is the loop (-1 left, 1 right); `t` runs from the crossing (-pi/2) round the tip (0) and back. */
export function eightCurve(s: number, t: number): { x: number; z: number; nx: number; nz: number } {
  const at = (q: number): [number, number] => { const k = Math.sin(q), x = (EIGHT.a * Math.cos(q)) / (1 + k * k); return [x, x * k]; };
  const [x, z] = at(t), [x0, z0] = at(t - 1e-4), [x1, z1] = at(t + 1e-4), l = Math.hypot(x1 - x0, z1 - z0);
  return { x: s * x, z, nx: (s * (z1 - z0)) / l, nz: -(x1 - x0) / l };
}
/** Point `o` outside the curve (inside if negative), never beyond the middle, where the other loop begins. */
export function eightAt(s: number, t: number, o: number): [number, number] {
  const c = eightCurve(s, t), x = c.x * s, nx = c.nx * s;
  if (o > 0 && x + nx * o < 0) o = -x / nx;
  if (o < 0 && c.z * c.nz > 0) o = Math.max(o, -c.z / c.nz);
  return [c.x + c.nx * o, c.z + c.nz * o];
}
export const TREE = { bench: 72, seat: 18, tub: 33, rim: 44, trunk: 8, crown: 78 } as const;
export const BENCH = { r0: 268, r1: 312, half: 0.5, top: 18 } as const;
export const CEILING = 208;

/** From a piece's own axes to the map. */
export function place(p: Piece, x: number, z: number): [number, number] {
  const a = (p.yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [p.x + x * c + z * s, p.z - x * s + z * c];
}
/** Where people sit at a piece: place and the way they look, in the piece's own axes. */
export function seats(p: Piece): { x: number; z: number; yaw: number }[] {
  if (p.kind === 'pod') return [1, -1].flatMap((s) => Array.from({ length: p.n ?? 3 }, (_, i, n = p.n ?? 3) => ({ x: (i - (n - 1) / 2) * DESK.seat, z: s * 62, yaw: s > 0 ? 180 : 0 })));
  if (p.kind === 'eight') return [-1, 1].flatMap((s) => EIGHT.seats.map((t) => { const c = eightCurve(s, t), o = EIGHT.depth + 26; return { x: c.x + c.nx * o, z: c.z + c.nz * o, yaw: (Math.atan2(c.nx, c.nz) * 180) / Math.PI + 180 }; }));
  if (p.kind === 'roundTable') return [40, 130, 220, 310].map((d) => { const a = (d * Math.PI) / 180; return { x: Math.sin(a) * 58, z: Math.cos(a) * 58, yaw: d + 180 }; });
  if (p.kind === 'meetingTable') return [-84, 0, 84].flatMap((x) => [{ x, z: 62, yaw: 180 }, { x, z: -62, yaw: 0 }]);
  return [];
}
/** Outline of the meeting table, by angle. */
export const oval = (a: number): [number, number] => { const c = Math.cos(a), s = Math.sin(a), k = (v: number) => Math.sign(v) * Math.abs(v) ** 0.6; return [k(c) * 130, k(s) * 42]; };

export function pieceBrushes(p: Piece): Brush[] {
  const out: Brush[] = [], add = (b: Brush) => { b.invisible = true; out.push(b); };
  const poly = (pts: [number, number][], y0: number, y1: number, mat: string) => add(prismBrush(pts.map(([x, z]) => place(p, x, z)), y0, y1, mat));
  const box = (x: number, z: number, w: number, d: number, y0: number, y1: number, mat = 'wood') => poly([[x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x + w / 2, z + d / 2], [x - w / 2, z + d / 2]], y0, y1, mat);
  const round = (r: number, y0: number, y1: number, mat: string, r1 = r) => add(cylinderBrush(p.x, p.z, r, y0, y1, mat, 20, r1));
  /** Piece of a ring between two angles, measured from +Z towards +X. */
  const arc = (r0: number, r1: number, a0: number, a1: number, n: number, y0: number, y1: number, mat = 'wood') => {
    for (let i = 0; i < n; i++) { const a = a0 + ((a1 - a0) * i) / n, b = a0 + ((a1 - a0) * (i + 1)) / n, P = (r: number, q: number): [number, number] => [Math.sin(q) * r, Math.cos(q) * r]; poly([P(r0, a), P(r1, a), P(r1, b), P(r0, b)], y0, y1, mat); }
  };
  switch (p.kind) {
    case 'chair': box(0, 0, 24, 24, 19, 25); box(0, -12, 22, 5, 25, 64); break;
    case 'cafeChair': box(0, 0, 21, 20, 18, 21); box(0, -10, 21, 3, 21, 40); break;
    case 'pod':
      box(0, 0, deskLength(p), DESK.depth, 33, DESK.top); box(0, 0, deskLength(p), 3, 6, DESK.split);
      for (const s of [-1, 1]) box(s * (deskLength(p) / 2 - 6), 0, 4, 78, 0, 33);
      for (const s of seats(p)) box(s.x, Math.sign(s.z) * 18, 28, 3, 41, 57);
      break;
    case 'eight':
      for (const s of [-1, 1]) for (const [t0, t1] of EIGHT_PARTS) {
        const n = Math.ceil((t1 - t0) / 0.13), T = (i: number) => t0 + ((t1 - t0) * i) / n;
        for (let i = 0; i < n; i++) for (const [o0, o1, y0, y1] of [[0, EIGHT.depth, 33, DESK.top], [-EIGHT.wall, 0, 0, DESK.split]]) {
          const pts = [eightAt(s, T(i), o0), eightAt(s, T(i), o1), eightAt(s, T(i + 1), o1), eightAt(s, T(i + 1), o0)].filter((q, k, all) => { const b = all[(k + 3) % 4]; return Math.hypot(q[0] - b[0], q[1] - b[1]) > 0.5; });
          if (pts.length > 2) poly(s > 0 ? pts : pts.reverse(), y0, y1, 'wood');
        }
      }
      break;
    case 'roundTable': round(38, 33, 36, 'wood'); round(5, 0, 33, 'wood'); break;
    case 'meetingTable': poly(Array.from({ length: 24 }, (_, i) => oval((i / 24) * 2 * Math.PI)), 33, 36, 'wood'); box(0, 0, 150, 16, 0, 33); break;
    case 'tree': round(TREE.bench, 0, TREE.seat, 'wood'); round(TREE.tub, TREE.seat, TREE.rim, 'concrete'); round(TREE.trunk, TREE.rim, 130, 'concrete'); round(TREE.trunk, 130, CEILING, 'concrete', 46); break;
    case 'fins': {
      const n = p.n ?? 6;
      for (let i = 0; i <= n; i++) box((i - n / 2) * 64, 0, 9, 30, 0, CEILING, 'concrete');
      for (let i = 0; i < n; i++) box((i - n / 2 + 0.5) * 64, 0, 55, 22, 32, 58);
      break;
    }
    case 'bench': arc(BENCH.r0, BENCH.r1, -BENCH.half, BENCH.half, 8, 8, BENCH.top); break;
    case 'arch': for (const x of [-27, 27]) box(x, 0, 12, 36, 0, CEILING, 'concrete'); box(0, 0, 42, 36, 158, CEILING, 'concrete'); box(0, 0, 42, 36, 0, 18, 'concrete'); box(0, 0, 11, 11, 18, 128, 'metal'); break;
    case 'sculpture': round(28, 0, 34, 'concrete'); round(9, 34, 96, 'concrete'); break;
    case 'balls': box(0, 0, 116, 5, 0, CEILING, 'metal'); break;
    case 'counter': box(0, 0, p.n ?? 120, 32, 0, 46); break;
    case 'shelf': box(0, 9, 128, 18, 0, 150); break;
    case 'pot': round(15, 0, 28, 'concrete'); break;
    case 'window': {
      const w = p.n ?? 128, { sill, top, round: r, thick } = WALL;
      box(0, 0, w, 3, sill, top, 'glass'); out[0].pane = true;
      // The round corners, cut straight.
      for (const s of [-1, 1]) for (const [y, k] of [[sill, 1], [top, -1]]) {
        const pts = [-1, 1].flatMap((d) => [[s * w / 2, y], [s * (w / 2 - r * 0.6), y], [s * w / 2, y + k * r * 0.6]].map(([x, h]) => { const [X, Z] = place(p, x, d * thick / 2); return vec3(X, h, Z); }));
        add(convexBrush(pts, [[0, 1, 2], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [2, 0, 3, 5]], 'walltan'));
      }
      break;
    }
    case 'door': break;
  }
  return out;
}

/** A lowered ceiling with an oval hole, over a whole room. */
export interface Soffit { x0: number; z0: number; x1: number; z1: number; cx: number; cz: number; rx: number; rz: number; y: number; band: string; mat: string; /** Boards of the band follow the edge of the hole. */ along?: boolean }
/** Edge of the hole and the wall behind it at `n` angles, the corners of the room among them, right round once. */
export function soffitRays(s: Soffit, n: number): { hole: [number, number]; wall: [number, number]; a: number }[] {
  const turns = Array.from({ length: n }, (_, i) => (i / n) * 2 * Math.PI);
  for (const x of [s.x0, s.x1]) for (const z of [s.z0, s.z1]) { const a = Math.atan2(z - s.cz, x - s.cx); turns.push(a < 0 ? a + 2 * Math.PI : a); }
  return turns.sort((a, b) => a - b).filter((a, i, all) => !i || a - all[i - 1] > 1e-4).map((a) => {
    const c = Math.cos(a), t = Math.sin(a), k = 1 / Math.hypot(c / s.rx, t / s.rz);
    const w = Math.min(c > 0 ? (s.x1 - s.cx) / c : c < 0 ? (s.x0 - s.cx) / c : Infinity, t > 0 ? (s.z1 - s.cz) / t : t < 0 ? (s.z0 - s.cz) / t : Infinity);
    return { a, hole: [s.cx + c * k, s.cz + t * k], wall: [s.cx + c * w, s.cz + t * w] };
  });
}
export function soffitBrushes(s: Soffit): Brush[] {
  const rays = soffitRays(s, 28);
  return rays.map((r, i) => { const q = rays[(i + 1) % rays.length], b = prismBrush([r.hole, r.wall, q.wall, q.hole], s.y, CEILING, 'concrete'); b.invisible = true; return b; });
}

/** Points of a shape with round ends around the line from a to b. */
export function stadium(a: Vec3, b: Vec3, r: number, n = 14): [number, number][] {
  const t = Math.atan2(b.z - a.z, b.x - a.x), out: [number, number][] = [];
  for (let i = 0; i <= n; i++) { const q = t - Math.PI / 2 + (i / n) * Math.PI; out.push([b.x + Math.cos(q) * r, b.z + Math.sin(q) * r]); }
  for (let i = 0; i <= n; i++) { const q = t + Math.PI / 2 + (i / n) * Math.PI; out.push([a.x + Math.cos(q) * r, a.z + Math.sin(q) * r]); }
  return out;
}
export const lift = (p: Vec3, y: number): Vec3 => vec3(p.x, p.y + y, p.z);
