import * as pc from 'playcanvas';
import { BENCH, CEILING, DESK, EIGHT, EIGHT_PARTS, eightAt, eightCurve, oval, type Piece, ROUND, seats, type Soffit, soffitRays, stadium, TREE } from '@sandline/shared/map/furniture.ts';
import { type Vec3, vec3 } from '@sandline/shared/math/vec3.ts';
import type { MapDef } from '@sandline/shared/map/types.ts';
import { type Batcher, hash } from './decor.ts';
import type { Glow, RGB } from './glow.ts';
import { pinUnlit } from './lightmap.ts';
import { ART, FITS, type Hung, SHEET } from './office-fit.ts';

/**
 * Everything one sees of the offices apart from their floors and walls (what hangs where: office-fit.ts): furniture over the collision shapes of
 * map/furniture.ts, ceilings, lamps, plants and the pictures on the walls. Curved things are built from patches with
 * smooth directions. What has no collision of its own is flat against a wall or out of reach.
 */
type V3 = pc.Vec3;
const V = (x: number, y: number, z: number) => new pc.Vec3(x, y, z), TAU = Math.PI * 2;

/** Draws in the axes of a piece: x right, y up, z ahead. */
class Kit {
  private readonly B: Batcher;
  private readonly m: pc.Mat4;
  constructor(B: Batcher, m: pc.Mat4) { this.B = B; this.m = m; }
  static at(B: Batcher, x: number, y: number, z: number, yaw: number): Kit { return new Kit(B, new pc.Mat4().setTRS(V(x, y, z), new pc.Quat().setFromEulerAngles(0, yaw, 0), pc.Vec3.ONE)); }
  /** Axes moved and turned within these. */
  sub(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): Kit { return new Kit(this.B, this.m.clone().mul(new pc.Mat4().setTRS(V(x, y, z), new pc.Quat().setFromEulerAngles(rx, ry, rz), pc.Vec3.ONE))); }

  patch(mat: string, p: V3[], n: V3[], uv?: readonly (readonly [number, number])[]): void {
    const P = p.map((v) => this.m.transformPoint(v)), N = n.map((v) => this.m.transformVector(v).normalize());
    // Corners run against the clock when seen from the side the surface looks at.
    const f = new pc.Vec3().cross(P[2].clone().sub(P[0]), P[3].clone().sub(P[1])), s = N[0].clone().add(N[1]).add(N[2]).add(N[3]);
    if (f.lengthSq() < 1e-6) return;
    if (f.dot(s) < 0) this.B.patch(mat, [P[0], P[3], P[2], P[1]], [N[0], N[3], N[2], N[1]], uv && [uv[0], uv[3], uv[2], uv[1]]);
    else this.B.patch(mat, P, N, uv);
  }
  flat(mat: string, a: V3, b: V3, c: V3, d: V3, n: V3, uv?: readonly (readonly [number, number])[]): void { this.patch(mat, [a, b, c, d], [n, n, n, n], uv); }
  /** Box by its middle and size; `cut` splits long sides, so that light can change along them. */
  box(mat: string, x: number, y: number, z: number, w: number, h: number, d: number, cut = 1e9): void {
    const s = [w / 2, h / 2, d / 2], c = [x, y, z];
    for (let k = 0; k < 3; k++) for (const q of [-1, 1]) {
      const i = (k + 1) % 3, j = (k + 2) % 3, ni = Math.max(1, Math.round((2 * s[i]) / cut)), nj = Math.max(1, Math.round((2 * s[j]) / cut)), n = [0, 0, 0]; n[k] = q;
      const P = (a: number, b: number) => { const v = [0, 0, 0]; v[k] = c[k] + q * s[k]; v[i] = c[i] + (2 * a / ni - 1) * s[i]; v[j] = c[j] + (2 * b / nj - 1) * s[j]; return V(v[0], v[1], v[2]); };
      for (let a = 0; a < ni; a++) for (let b = 0; b < nj; b++) this.flat(mat, P(a, b), P(a + 1, b), P(a + 1, b + 1), P(a, b + 1), V(n[0], n[1], n[2]));
    }
  }
  /** Curved surface from a function of two numbers from 0 to 1; `side` -1 turns it inside out. */
  surf(mat: string, nu: number, nv: number, f: (u: number, v: number) => V3, side = 1, uv?: (u: number, v: number) => readonly [number, number]): void {
    const e = 1e-3, at: V3[][] = [], dir: V3[][] = [];
    for (let i = 0; i <= nu; i++) { at.push([]); dir.push([]); for (let j = 0; j <= nv; j++) {
      const u = i / nu, v = j / nv, q = Math.min(1 - e, Math.max(e, v));
      const n = new pc.Vec3().cross(f(u + e, q).sub(f(u - e, q)), f(u, Math.min(1, q + e)).sub(f(u, Math.max(0, q - e))));
      at[i].push(f(u, v)); dir[i].push(n.normalize().mulScalar(side));
    } }
    const T = uv ?? null;
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) this.patch(mat, [at[i][j], at[i + 1][j], at[i + 1][j + 1], at[i][j + 1]], [dir[i][j], dir[i + 1][j], dir[i + 1][j + 1], dir[i][j + 1]], T ? [T(i / nu, j / nv), T((i + 1) / nu, j / nv), T((i + 1) / nu, (j + 1) / nv), T(i / nu, (j + 1) / nv)] : undefined);
  }
  /** Turned shape: [radius, height] from the bottom up, each step with a sharp edge unless `smooth`. Angles run from +Z to +X. */
  turn(mat: string, profile: readonly (readonly [number, number])[], sides: number, smooth = false, a0 = 0, a1 = TAU, side = 1): void {
    const S = (q: number, r: number, y: number) => V(Math.sin(q) * r, y, Math.cos(q) * r), nrm = profile.map(() => [0, 0] as [number, number]), seg: [number, number][] = [];
    for (let k = 0; k + 1 < profile.length; k++) { const dr = profile[k + 1][0] - profile[k][0], dy = profile[k + 1][1] - profile[k][1], l = Math.hypot(dr, dy) || 1; seg.push([(dy / l) * side, (-dr / l) * side]); }
    profile.forEach((_, k) => { const a = seg[Math.max(0, k - 1)], b = seg[Math.min(seg.length - 1, k)], l = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1; nrm[k] = [(a[0] + b[0]) / l, (a[1] + b[1]) / l]; });
    for (let i = 0; i < sides; i++) for (let k = 0; k + 1 < profile.length; k++) {
      const p = a0 + ((a1 - a0) * i) / sides, q = a0 + ((a1 - a0) * (i + 1)) / sides, A = profile[k], C = profile[k + 1], na = smooth ? nrm[k] : seg[k], nc = smooth ? nrm[k + 1] : seg[k];
      this.patch(mat, [S(p, ...A), S(q, ...A), S(q, ...C), S(p, ...C)], [S(p, ...na), S(q, ...na), S(q, ...nc), S(p, ...nc)]);
    }
  }
  /** Box with round edges, like a cushion. */
  cushion(mat: string, w: number, h: number, d: number, nu = 12, nv = 6, k = 0.32): void {
    const p = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e, at: V3[][] = [], dir: V3[][] = [];
    for (let i = 0; i <= nu; i++) { at.push([]); dir.push([]); for (let j = 0; j <= nv; j++) {
      const a = (i / nu) * TAU + 1e-3, b = (j / nv - 0.5) * Math.PI, ca = Math.cos(a), sa = Math.sin(a), cb = Math.max(1e-4, Math.cos(b)), sb = Math.sin(b);
      at[i].push(V((w / 2) * p(ca, k) * p(cb, k), (h / 2) * p(sb, k), (d / 2) * p(sa, k) * p(cb, k)));
      dir[i].push(V(p(ca, 2 - k) * p(cb, 2 - k) / w, p(sb, 2 - k) / h, p(sa, 2 - k) * p(cb, 2 - k) / d).normalize());
    } }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) this.patch(mat, [at[i][j], at[i + 1][j], at[i + 1][j + 1], at[i][j + 1]], [dir[i][j], dir[i + 1][j], dir[i + 1][j + 1], dir[i][j + 1]]);
  }
  /** Round bar from a to b. */
  bar(mat: string, a: V3, b: V3, r: number, r1 = r, sides = 6): void {
    const d = b.clone().sub(a).normalize(), s = new pc.Vec3().cross(d, Math.abs(d.y) > 0.9 ? V(1, 0, 0) : V(0, 1, 0)).normalize(), t = new pc.Vec3().cross(d, s), R = (i: number) => s.clone().mulScalar(Math.cos((i / sides) * TAU)).add(t.clone().mulScalar(Math.sin((i / sides) * TAU)));
    for (let i = 0; i < sides; i++) { const p = R(i), q = R(i + 1), P = (c: V3, k: V3, l: number) => c.clone().add(k.clone().mulScalar(l)); this.patch(mat, [P(a, p, r), P(a, q, r), P(b, q, r1), P(b, p, r1)], [p, q, q, p]); }
  }
  ball(mat: string, x: number, y: number, z: number, r: number, nu = 10, nv = 6): void { this.surf(mat, nu, nv, (u, v) => { const a = u * TAU, b = (v - 0.5) * Math.PI; return V(x + Math.cos(b) * Math.sin(a) * r, y + Math.sin(b) * r, z + Math.cos(b) * Math.cos(a) * r); }); }
  /** Part of the picture sheet, upright, facing +Z; also cut into pieces for the light. */
  picture(id: keyof typeof ART, x: number, y: number, z: number, w: number, h: number): void {
    const [u0, v0, uw, vh] = ART[id], n = Math.max(1, Math.round(w / 64)), m = Math.max(1, Math.round(h / 64)), P = (i: number, j: number) => V(x + (i / n - 0.5) * w, y + (j / m - 0.5) * h, z), T = (i: number, j: number) => [(u0 + (uw * i) / n) / SHEET, (v0 + vh * (1 - j / m)) / SHEET] as const;
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) this.flat('o:art', P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1), V(0, 0, 1), [T(i, j), T(i + 1, j), T(i + 1, j + 1), T(i, j + 1)]);
  }
  /** Line of light round a panel with round corners, on a wall. */
  outline(mat: string, x: number, y: number, z: number, w: number, h: number, r: number, t: number, depth: number): void {
    const pts = rounded(w, h, r), N = pts.length;
    for (let i = 0; i < N; i++) {
      const [a, b] = pts[i], [c, d] = pts[(i + 1) % N], l0 = Math.hypot(a, b) || 1, l1 = Math.hypot(c, d) || 1, O = (px: number, py: number, l: number, k: number, q: number) => V(x + px + (px / l) * k, y + py + (py / l) * k, z + q);
      this.flat(mat, O(a, b, l0, 0, depth), O(c, d, l1, 0, depth), O(c, d, l1, t, depth), O(a, b, l0, t, depth), V(0, 0, 1));
      this.flat(mat, O(a, b, l0, t, 0), O(c, d, l1, t, 0), O(c, d, l1, t, depth), O(a, b, l0, t, depth), V(a + c, b + d, 0).normalize());
    }
  }
  /** Raised panel with round corners. */
  panel(mat: string, x: number, y: number, z: number, w: number, h: number, r: number, depth: number): void {
    const pts = rounded(w, h, r), N = pts.length, F = V(0, 0, 1);
    for (let i = 0; i < N; i++) { const [a, b] = pts[i], [c, d] = pts[(i + 1) % N]; for (const [p, q] of [[0, 0.5], [0.5, 1]]) this.flat(mat, V(x + a * p, y + b * p, z + depth), V(x + c * p, y + d * p, z + depth), V(x + c * q, y + d * q, z + depth), V(x + a * q, y + b * q, z + depth), F); this.flat(mat, V(x + a, y + b, z), V(x + c, y + d, z), V(x + c, y + d, z + depth), V(x + a, y + b, z + depth), V(a + c, b + d, 0).normalize()); }
  }
}
/** Outline of a rectangle with round corners, cut along its sides too. */
function rounded(w: number, h: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [sx, sy, a] of [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]]) {
    for (let i = 0; i <= 5; i++) { const q = ((a + i * 18) * Math.PI) / 180; out.push([sx * (w / 2 - r) + Math.cos(q) * r, sy * (h / 2 - r) + Math.sin(q) * r]); }
    out.push(a % 180 ? [sx * w / 2, 0] : [0, sy * h / 2]);
  }
  return out;
}

const DRAW: Record<Piece['kind'], (K: Kit, p: Piece, r: (salt: number) => number) => void> = {
  chair(K) {
    for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU + 0.3, x = Math.sin(a), z = Math.cos(a); K.bar('o:black', V(0, 5.5, 0), V(x * 13, 3.6, z * 13), 1.5, 1, 5); K.sub(x * 13, 1.8, z * 13, 0, (a * 180) / Math.PI, 90).turn('o:black', [[0, -1.2], [1.8, -1.2], [1.8, 1.2], [0, 1.2]], 7); }
    K.turn('o:black', [[2.4, 5], [2.4, 11], [1.3, 11], [1.3, 19]], 8);
    K.sub(0, 22, 0).cushion('o:cloth', 25, 6, 25);
    const back = K.sub(0, 45, -12, -7);
    back.surf('o:cloth', 12, 8, (u, v) => { const a = u * TAU, b = (v - 0.5) * Math.PI, q = (s: number, e: number) => Math.sign(s) * Math.abs(s) ** e, x = q(Math.cos(a), 0.35) * q(Math.cos(b), 0.35), y = q(Math.sin(b), 0.45); return V(x * (11.5 - 1.6 * y), y * 20, q(Math.sin(a), 0.5) * q(Math.cos(b), 0.35) * 2.4 + x * x * 2.6 - 1.4 * Math.cos(y * 2.4)); }, -1);
    K.box('o:black', 0, 26, -12.5, 6, 14, 1.6);
    for (const s of [-1, 1]) { K.bar('o:black', V(s * 11, 21, 2), V(s * 14, 31, 0), 1, 1, 5); K.sub(s * 14, 32, 0).cushion('o:black', 3.4, 2, 14, 8, 4); }
  },
  cafeChair(K) {
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) K.bar('o:white', V(x * 7, 19, z * 6.5), V(x * 10, 0, z * 9.5), 1.3, 0.8, 6);
    K.sub(0, 20, 0).cushion('o:grey', 21, 3, 20);
    // Bucket back with upright slats and a thick rim.
    const P = (u: number, y: number) => { const a = (u - 0.5) * 3.5, r = 10.6 + (y - 20) * 0.08; return V(Math.sin(a) * r, y - 5 * (1 - Math.cos(a)) * ((y - 20) / 20), -Math.cos(a) * r + 0.6); };
    for (let i = 0; i <= 14; i++) K.bar('o:grey', P(i / 14, 20), P(i / 14, 38), 0.75, 0.75, 4);
    for (let i = 0; i < 14; i++) K.bar('o:grey', P(i / 14, 38), P((i + 1) / 14, 38), 1.5, 1.5, 6);
  },
  pod(K, p, r) {
    const L = DESK.length, D = DESK.depth;
    K.box('o:white', 0, 34.8, 0, L, 2.4, D, 44); K.box('o:tan', 0, 33, 0, L - 4, 1.4, D - 4);
    K.box('o:black', 0, 21, 0, L - 28, 22, 2, 64);
    // Ribbed glass in a black frame.
    for (const x of [-L / 2 + 1, 0, L / 2 - 1]) K.box('o:black', x, 47, 0, 1.4, 22, 1.8);
    K.box('o:black', 0, 57.5, 0, L, 1, 1.8, 64);
    for (const z of [-0.5, 0.5]) for (let i = 0; i < 4; i++) { const x = (i / 4 - 0.5) * L, w = L / 4; K.flat('o:fluted', V(x, 36, z), V(x + w, 36, z), V(x + w, 57, z), V(x, 57, z), V(0, 0, z * 2), [[0, 1], [3, 1], [3, 0], [0, 0]]); }
    // Slanted end panels: black frame, tan boards with slots.
    for (const s of [-1, 1]) {
      const x = s * 116; for (const t of [-1, 1]) { K.bar('o:black', V(x, 1, t * 38), V(x, 33, t * 12), 1.6, 1.6, 4); K.bar('o:black', V(x, 1, t * 6), V(x, 33, t * 36), 1.6, 1.6, 4); }
      K.box('o:black', x, 1.2, 0, 3, 2.4, 78);
      for (let i = 0; i < 6; i++) { const y = 5 + i * 5, k = y / 33; for (const t of [-1, 1]) K.box('o:tan', x, y, t * (22 + 1.5 * k), 1.8, 3.2, 32 - Math.abs(k - 0.5) * 18); }
    }
    seats(p).forEach((s, i) => { const f = Math.sign(s.z); station(K.sub(s.x, DESK.top, f * 18, 0, f > 0 ? 0 : 180), r(i + 20), i); if (r(i + 40) < 0.7) K.box('o:black', s.x + 30, 9, f * 20, 8, 17, 18); });
  },
  roundDesk(K, p, r) {
    const a0 = ROUND.gap, a1 = TAU - ROUND.gap, { hole, rim, edge } = ROUND;
    K.turn('o:white', [[rim, 33.6], [edge - 1, 33.6], [edge, 34.4], [edge, 35.4], [edge - 0.8, 36], [(rim + edge) / 2, 36], [rim, 36]], 44, false, a0, a1);
    K.turn('o:tan', [[hole, 0], [rim, 0], [rim, DESK.split], [hole, DESK.split]], 44, false, a0, a1); K.turn('o:tan', [[hole, 0], [hole, DESK.split]], 44, false, a0, a1, -1);
    // Louvred shelf for cables, and the towers on it.
    for (let i = 0; i < 4; i++) K.turn('o:black', [[104 + i * 8, 7], [110 + i * 8, 7.6], [110 + i * 8, 8.6], [104 + i * 8, 8]], 30, false, a0 + 0.06, a1 - 0.06);
    const end = (a: number, tan: boolean) => deskLegs(K.sub(0, 0, 0, 0, (a * 180) / Math.PI), hole, rim, edge, tan);
    end(a0, true); end(a1, true); for (const k of [0.25, 0.5, 0.75]) end(a0 + (a1 - a0) * k, false);
    seats(p).forEach((s, i) => { const a = Math.atan2(s.x, s.z), E = K.sub(0, 0, 0, 0, (a * 180) / Math.PI); station(E.sub(0, DESK.top, 110), r(i + 20), i); E.box('o:black', 26, 17, 118, 8, 17, 18); if (r(i + 60) < 0.6) E.box('o:black', 37, 17, 119, 8, 17, 18); });
  },
  eight(K, _, r) {
    const { wall, depth, gap } = EIGHT, UP = V(0, 1, 0), DOWN = V(0, -1, 0), RIM = 100;
    /** Axes with the curve `RIM` ahead, as if this part of the desk were round. */
    const along = (s: number, t: number) => { const c = eightCurve(s, t); return K.sub(c.x - c.nx * RIM, 0, c.z - c.nz * RIM, 0, (Math.atan2(c.nx, c.nz) * 180) / Math.PI); };
    for (const s of [-1, 1]) for (const [t0, t1] of EIGHT_PARTS) {
      const at = (o: number, y: number, t: number) => { const [x, z] = eightAt(s, t, o); return V(x, y, z); }, out = (t: number, k: number) => { const c = eightCurve(s, t); return V(c.nx * k, 0, c.nz * k); };
      /** Strip along the desk between two distances and heights; it looks up, down, outwards (1) or into the loop (-1). */
      const strip = (mat: string, o0: number, y0: number, o1: number, y1: number, look: V3 | number, a0 = t0, a1 = t1) => { const N = Math.ceil((a1 - a0) / 0.065); for (let i = 0; i < N; i++) { const a = a0 + ((a1 - a0) * i) / N, b = a0 + ((a1 - a0) * (i + 1)) / N, n = (t: number) => (typeof look === 'number' ? out(t, look) : look); K.patch(mat, [at(o0, y0, a), at(o0, y0, b), at(o1, y1, b), at(o1, y1, a)], [n(a), n(b), n(b), n(a)]); } };
      strip('o:white', 0, 36, depth / 2, 36, UP); strip('o:white', depth / 2, 36, depth, 36, UP); strip('o:white', depth, 33.6, depth, 36, 1); strip('o:white', 0, 33.6, depth, 33.6, DOWN);
      strip('o:tan', 0, 0, 0, 33.6, 1); strip('o:tan', 0, 36, 0, DESK.split, 1); strip('o:tan', -wall, DESK.split, 0, DESK.split, UP); for (const y of [0, 29]) strip('o:tan', -wall, y, -wall, y + 29, -1);
      // Louvred shelf for the towers; it ends where the loops close in on each other.
      const a0 = Math.max(t0 + 0.04, -1.15), a1 = Math.min(t1 - 0.04, 1.15); for (let i = 0; i < 4; i++) { const o = 10 + i * 8; strip('o:black', o, 8, o + 6, 8.6, UP, a0, a1); strip('o:black', o + 6, 7.4, o + 6, 8.6, 1, a0, a1); }
    }
    for (const s of [-1, 1]) { for (const t of gap) deskLegs(along(s, t), RIM - wall, RIM, RIM + depth, true); for (const t of [-0.86, -0.53, -0.18, 0.15]) deskLegs(along(s, t), RIM - wall, RIM, RIM + depth, false); }
    [-1, 1].forEach((s, k) => EIGHT.seats.forEach((t, j) => { const E = along(s, t), i = k * 6 + j; station(E.sub(0, DESK.top, RIM + 16), r(i + 20), i); E.box('o:black', 26, 17, RIM + 24, 8, 17, 18); }));
  },
  roundTable(K) {
    K.turn('o:white', [[0, 33.8], [36, 33.8], [38, 34.8], [37.4, 36], [18, 36], [0, 36]], 28);
    for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU + 0.8; K.bar('teak', V(Math.sin(a) * 4, 33, Math.cos(a) * 4), V(Math.sin(a) * 20, 0, Math.cos(a) * 20), 2.2, 1.3, 6); }
    vase(K, 0, 36, 0);
  },
  meetingTable(K) {
    const N = 40, at = (u: number, k: number, y: number) => { const [x, z] = oval(u * TAU); return V(x * k, y, z * k); };
    for (let i = 0; i < 4; i++) K.surf('teak', N, 1, (u, v) => at(u, (i + v) / 4, 36), 1); K.surf('o:black', N, 1, (u, v) => at(u, 1, 33 + v * 3), -1);
    K.box('slatwood', 0, 16, 0, 150, 32, 14, 40); K.box('o:black', 0, 36.4, 0, 60, 0.6, 9); vase(K, 48, 36, 0);
  },
  tree(K, _, r) {
    const T = TREE;
    K.turn('o:grey', [[40, 0], [46, 9]], 28); K.turn('o:white', [[46, 8], [T.bench - 2, 8], [T.bench, 9.5], [T.bench, 15]], 44, true);
    // Teak boards run from the tub outwards.
    const boards = 48; for (let i = 0; i < boards; i++) { const a = (i / boards) * TAU, b = ((i + 0.93) / boards) * TAU, c = ((i + 1) / boards) * TAU, S = (q: number, k: number, y: number) => V(Math.sin(q) * k, y, Math.cos(q) * k), o = r(i + 5) * 7, up = V(0, 1, 0); for (const [k0, k1] of [[T.tub - 2, 52], [52, T.bench]]) { K.flat('teak', S(a, k0, T.seat), S(b, k0, T.seat), S(b, k1, T.seat), S(a, k1, T.seat), up, [[o, k0 / 72], [o + 0.145, k0 / 72], [o + 0.145, k1 / 72], [o, k1 / 72]]); K.flat('o:black', S(b, k0, T.seat - 0.6), S(c, k0, T.seat - 0.6), S(c, k1, T.seat - 0.6), S(b, k1, T.seat - 0.6), up); } }
    K.turn('teak', [[T.bench, 15], [T.bench, T.seat]], 44);
    K.turn('terrazzo', [[T.tub, T.seat], [T.tub, T.rim - 1], [T.tub - 1, T.rim], [T.tub - 4, T.rim], [T.tub - 4, T.rim - 5]], 32); K.turn('o:soil', [[T.tub - 3, T.rim - 4], [0, T.rim - 3]], 20, true);
    bush(K, 0, T.rim - 4, 0, T.tub + 4, 17, 74, r);
    // The column opens like a trumpet under a ring of light.
    const y1 = CEILING - 5; K.turn('o:trunk', [[T.trunk, T.rim - 4], [T.trunk, 90], ...Array.from({ length: 11 }, (_, i): [number, number] => { const k = (i + 1) / 11; return [T.trunk + (T.crown - T.trunk) * k ** 3.2, 90 + (y1 - 90) * (1 - (1 - k) ** 1.5)]; })], 36, true);
    K.turn('o:trunk', [[T.crown, y1], [T.crown, y1 + 1.5]], 36); K.turn('o:led', [[T.crown - 1, y1 + 1.6], [T.crown + 3, y1 + 4.4]], 36, false, 0, TAU, -1); K.turn('o:led', [[T.crown - 1, y1 + 1.6], [T.crown + 3, y1 + 4.4]], 36);
  },
  fins(K, p, r) {
    const n = p.n ?? 6;
    for (let i = 0; i <= n; i++) K.box('o:grey', (i - n / 2) * 64, CEILING / 2, 0, 9, CEILING, 30, 52);
    for (let i = 0; i < n; i++) { const x = (i - n / 2 + 0.5) * 64; K.box('o:tan', x, 44, 0, 55, 24, 22, 28); K.box('o:soil', x, 56.4, 0, 52, 1, 19); bush(K, x, 55, 0, 22, 9, 16, (s) => r(s + i * 97), 0.5); monstera(K, x, 56, 0, 9, 44, (s) => r(s + i * 53)); }
  },
  bench(K) {
    const { r0, r1, half, top } = BENCH, c = (r0 + r1) / 2;
    K.turn('o:tan', [[r0, 8], [r1, 8], [r1, top - 4], [r0, top - 4]], 16, false, -half, half); K.turn('o:tan', [[r0, 8], [r0, top - 4]], 16, false, -half, half, -1);
    K.surf('o:velvet', 20, 10, (u, v) => { const a = (u - 0.5) * 2 * half, b = v * Math.PI, q = (s: number, e: number) => Math.sign(s) * Math.abs(s) ** e, k = c - q(Math.cos(b), 0.3) * (r1 - r0) / 2; return V(Math.sin(a) * k, top - 4 + q(Math.sin(b), 0.4) * 5, Math.cos(a) * k); }, -1);
    for (const s of [-1, 1]) { const E = K.sub(0, 0, 0, 0, (s * half * 180) / Math.PI); E.box('o:tan', 0, 11, c, 1.5, 6, r1 - r0); E.box('o:velvet', 0, top - 1.8, c, 1, 5, r1 - r0 - 3); }
    K.turn('o:led', [[r0 + 5, 7.9], [r0 + 8, 7.9]], 16, false, -half, half);
  },
  arch(K) {
    for (const x of [-27, 27]) K.box('o:grey', x, CEILING / 2, 0, 12, CEILING, 36, 52);
    K.box('o:grey', 0, 183, 0, 42, 50, 36); K.box('o:tan', 0, 9, 0, 42, 18, 37);
    // Round corners under the lintel, a line of light inside.
    for (const s of [-1, 1]) K.surf('o:grey', 6, 1, (u, v) => { const a = u * Math.PI / 2; return V(s * (21 - 10 + Math.sin(a) * 10), 148 + Math.cos(a) * 10, (v - 0.5) * 36); }, s);
    for (const z of [-17, 17]) for (const s of [-1, 1]) for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI / 2, b = ((i + 1) / 6) * Math.PI / 2; K.flat('o:grey', V(s * 21, 158, z), V(s * (11 + Math.sin(a) * 10), 148 + Math.cos(a) * 10, z), V(s * (11 + Math.sin(b) * 10), 148 + Math.cos(b) * 10, z), V(s * 21, 158, z), V(0, 0, z)); }
    K.box('o:led', 0, 157.6, 0, 24, 0.8, 3);
    // Slender figure that holds up a lamp.
    K.turn('o:gloss', [[0, 18], [11, 18], [11, 20], [9, 21], [0, 21]], 20);
    K.surf('o:gloss', 14, 26, (u, v) => { const a = u * TAU, y = 21 + v * 78, w = 3 + 4.4 * Math.exp(-(((v - 0.42) / 0.17) ** 2)) + 3.6 * Math.exp(-(((v - 0.84) / 0.12) ** 2)) - 1.6 * Math.exp(-(((v - 0.64) / 0.07) ** 2)) - 1.4 * v ** 8, bow = Math.sin(v * 5) * 1.8; return V(Math.sin(a) * w + bow, y, Math.cos(a) * w * 0.7); });
    K.ball('o:gloss', 0, 106, 0, 4.4); K.bar('o:gloss', V(-1, 98, 0), V(-1, 103, 0), 1.6, 1.4);
    for (const s of [-1, 1]) { K.bar('o:gloss', V(s * 4 - 1, 95, 0), V(s * 9, 109, 0), 1.5, 1.1); K.bar('o:gloss', V(s * 9, 109, 0), V(s * 3.4, 121, 0), 1.1, 0.8); } K.ball('o:lens', 0, 125, 0, 6.6, 14, 8);
  },
  sculpture(K) {
    K.turn('o:white', [[24, 0], [28, 3], [28, 32], [26, 34], [0, 34]], 32); K.box('o:black', 0, 37, 0, 22, 6, 22);
    // Twisted sail of white stone.
    for (const o of [0, 0.5]) K.surf('o:stone', 40, 10, (u, v) => { const w = (13 * Math.sin(Math.min(1, u * 1.5) * Math.PI * 0.62) * (1 - u) ** 0.8 + 1.4), a = u * 8.5 + o * TAU, s = v * w; return V(Math.sin(a) * s + Math.cos(a) * 1.6 * (1 - v), 40 + u * 56 - v * v * 4, Math.cos(a) * s - Math.sin(a) * 1.6 * (1 - v)); }, 1);
    for (const o of [0, 0.5]) K.surf('o:stone', 40, 10, (u, v) => { const w = (13 * Math.sin(Math.min(1, u * 1.5) * Math.PI * 0.62) * (1 - u) ** 0.8 + 1.4), a = u * 8.5 + o * TAU, s = v * w; return V(Math.sin(a) * s - Math.cos(a) * 1.6 * (1 - v), 40 + u * 56 - v * v * 4 - 0.8, Math.cos(a) * s + Math.sin(a) * 1.6 * (1 - v)); }, -1);
  },
  balls(K, _, r) {
    for (const x of [-57, 57]) K.box('o:black', x, CEILING / 2, 0, 3, CEILING, 5, 70); K.box('o:black', 0, 2, 0, 116, 4, 5);
    for (let i = 0; i < 8; i++) { const x = -49 + i * 14; K.bar('o:black', V(x, 0, 0), V(x, CEILING, 0), 0.6, 0.6, 4); for (let j = 0; j < 13; j++) K.ball(r(i * 20 + j) < 0.5 ? 'o:gold' : 'o:silver', x, 12 + j * 15 + (i % 2) * 7, 0, 5.6, 12, 8); }
  },
  counter(K, p) {
    const w = p.n ?? 120;
    K.box('slatwood', 0, 21.5, 0, w - 2, 43, 28, 44); K.box('o:white', 0, 44.8, 0, w, 2.4, 32, 48); K.box('o:black', 0, 2, 0, w - 1, 4, 29); K.box('o:led', 0, 43, 14.6, w - 8, 0.8, 0.8);
    K.box('o:gold', 0, 30, 14.2, w - 2, 1, 0.8); K.box('o:gold', 0, 30, -14.2, w - 2, 1, 0.8);
  },
  shelf(K, _, r) {
    K.box('o:tan', 0, 75, 1, 128, 150, 2, 48); for (const x of [-63, -21, 21, 63]) K.box('o:tan', x, 75, 9, 2, 150, 18, 48);
    for (let j = 0; j < 5; j++) { const y = 1 + j * 37; K.box('o:tan', 0, y, 9, 128, 2, 18, 44); if (j) K.box('o:led', 0, y - 1.3, 3, 124, 0.7, 1.4); }
    K.box('o:tan', 0, 19, 17.6, 126, 34, 1, 44); for (const x of [-21, 21]) K.box('o:black', x, 19, 18.2, 0.6, 34, 0.3);
    for (let i = 0; i < 3; i++) for (let j = 1; j < 4; j++) {
      const x = -42 + i * 42, y = 2 + j * 37, k = r(i * 7 + j), c = K.sub(x, y, 9);
      if (k < 0.3) for (let b = 0, at = -15; b < 8; b++) { const w = 2.4 + r(b + i * 31 + j) * 2.4, h = 17 + r(b * 3 + j) * 8; c.box(['o:book1', 'o:book2', 'o:book3', 'o:white', 'o:tan'][Math.floor(r(b * 5 + i + j) * 5)], at + w / 2, h / 2, -1, w - 0.3, h, 12); at += w; }
      else if (k < 0.55) vase(c, r(i + j) * 12 - 6, 0, 0); else if (k < 0.78) { c.ball('o:gold', -6, 6, 0, 6, 12, 8); c.turn('o:white', [[4, 0], [6, 8], [3, 15], [4, 20]], 14, true); }
      else { c.box('o:black', 0, 12, -3, 22, 24, 1.4); c.box('o:gold', 0, 12, -2.2, 17, 19, 0.4); }
    }
  },
  pot(K, _, r) { K.turn('o:tan', [[11, 0], [15, 26], [15, 28], [13, 28], [13, 25]], 24); K.turn('o:gold', [[14.4, 20], [14.9, 22]], 24); K.turn('o:soil', [[13, 25], [0, 26]], 14, true); monstera(K, 0, 25, 0, 13, 62, r); },
};

/** Slanted leg under a round desk, seen along its radius; `tan` closes the end of the desk as well. */
function deskLegs(E: Kit, hole: number, rim: number, edge: number, tan: boolean): void {
  if (tan) { E.box('o:tan', 0, 34.8, (hole + edge) / 2, 1, 2.4, edge - hole); E.box('o:tan', 0, 29, (hole + rim) / 2, 1, 58, rim - hole); }
  for (const [z0, z1] of [[rim + 4, rim + 52], [rim + 56, rim + 28]]) E.bar('o:black', V(0, 0, z0), V(0, 33, z1), 2, 2, 4);
  E.surf('o:tan', 4, 1, (u, v) => V(0.4 * (v - 0.5), v * 33, rim + 8 + v * 22 + u * 40), 1); E.surf('o:tan', 4, 1, (u, v) => V(0, v * 33, rim + 8 + v * 22 + u * 40), -1);
}

/** Monitor, keyboard and mouse; the person sits towards +Z. */
function station(K: Kit, k: number, i: number): void {
  const S = K.sub(0, 0, 0, -3), lit = k < 0.55, x = [-13, 13, 13, -13], y = [6, 6, 21, 21];
  K.sub(0, 0, 0).turn('o:black', [[0, 0], [7, 0], [7, 0.8], [0, 1.2]], 14); K.box('o:black', 0, 6, -1.2, 3, 11, 1.2); S.box('o:black', 0, 13.5, 0, 28, 17, 1.6);
  if (lit) { const c = Math.floor((k / 0.55) * 4) % 4, u = (c % 2) / 2, v = Math.floor(c / 2) / 2; S.flat('o:screens', V(x[0], y[0], 0.95), V(x[1], y[1], 0.95), V(x[2], y[2], 0.95), V(x[3], y[3], 0.95), V(0, 0, 1), [[u, v + 0.5], [u + 0.5, v + 0.5], [u + 0.5, v], [u, v]]); }
  else S.flat('o:dark', V(x[0], y[0], 0.95), V(x[1], y[1], 0.95), V(x[2], y[2], 0.95), V(x[3], y[3], 0.95), V(0, 0, 1));
  K.sub(-1, 0.7, 15, 0, i % 2 ? 4 : -3).box('o:black', 0, 0, 0, 19, 1.2, 6.4); K.sub(13, 0.8, 16).cushion('o:black', 3, 1.8, 5, 6, 4);
  if (k > 0.7) K.sub(-17, 0, 8).turn('o:white', [[1.6, 0], [2, 4], [1.6, 4]], 10); else if (k < 0.18) K.sub(18, 0.4, 4, 0, 12).box('o:book2', 0, 0.6, 0, 8, 1.2, 11);
}
function vase(K: Kit, x: number, y: number, z: number): void { const k = K.sub(x, y, z); k.turn('o:gold', [[2.6, 0], [3.8, 3], [4.4, 6], [3.4, 9.5]], 14, true); k.turn('o:white', [[3.4, 9.4], [2.4, 11.5], [2.9, 13]], 14, true); bush(k, 0, 12, 0, 5, 6, 12, (s) => hash(x + 3, z + 7, s), 0.42); }

/** Small leaves in crossed pictures over a dome. */
function bush(K: Kit, x: number, y: number, z: number, r: number, h: number, n: number, q: (salt: number) => number, k = 1): void {
  for (let i = 0; i < n; i++) {
    const a = i * 2.4, d = Math.sqrt((i + 0.5) / n), c = V(x + Math.sin(a) * r * d * 0.9, y + h * (1 - d * d * 0.55) + q(i) * 4 * k, z + Math.cos(a) * r * d * 0.9), out = V(Math.sin(a) * d, 0.75, Math.cos(a) * d).normalize(), w = (9 + q(i + 200) * 5) * k, t = new pc.Vec3().cross(out, V(Math.cos(a * 1.7), 0.2, Math.sin(a * 1.7))).normalize().mulScalar(w), b = new pc.Vec3().cross(out, t).normalize().mulScalar(w);
    K.flat('o:bush', c.clone().sub(t).sub(b), c.clone().add(t).sub(b), c.clone().add(t).add(b), c.clone().sub(t).add(b), out, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
}
/** Large split leaves on bent stems. */
function monstera(K: Kit, x: number, y: number, z: number, n: number, h: number, q: (salt: number) => number): void {
  for (let i = 0; i < n; i++) {
    const a = i * 2.4 + q(i), up = h * (0.35 + 0.65 * ((i + 1) / n)), out = 13 - 8 * (i / n) + q(i + 9) * 5, dir = V(Math.sin(a), 0, Math.cos(a)), tip = V(x + dir.x * out, y + up, z + dir.z * out), s = 7 + q(i + 30) * 4.5, side = V(dir.z, 0, -dir.x);
    K.bar('o:stem', V(x, y, z), tip, 0.5, 0.35, 4);
    const P = (u: number, v: number) => tip.clone().add(side.clone().mulScalar(u * s)).add(dir.clone().mulScalar(v * s * 1.7)).add(V(0, 3 - v * v * s * 0.75 - Math.abs(u) * 1.8, 0)), N = dir.clone().mulScalar(0.45).add(V(0, 0.9, 0)).normalize();
    for (const [u0, u1] of [[-1, 0], [0, 1]]) for (const [v0, v1] of [[-0.15, 0.5], [0.5, 1.1]]) { const T = (u: number, v: number) => [(u + 1) / 2, (v + 0.15) / 1.25] as const; K.patch('o:plant', [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)], [N, N, N, N], [T(u0, v0), T(u1, v0), T(u1, v1), T(u0, v1)]); }
  }
}

/** Underside, edge and slots of a lowered ceiling. */
function soffit(B: Batcher, s: Soffit): void {
  const K = Kit.at(B, 0, 0, 0, 0), rays = soffitRays(s, 72), N = rays.length, down = V(0, -1, 0), y = s.y, wood = s.band === 'slatwood';
  for (let i = 0; i < N; i++) {
    const p = rays[i], q = rays[(i + 1) % N], at = (r: typeof p, k: number, h: number) => V(r.hole[0] + (r.wall[0] - r.hole[0]) * k, h, r.hole[1] + (r.wall[1] - r.hole[1]) * k), far = (r: typeof p) => Math.min(0.8, 92 / Math.hypot(r.wall[0] - r.hole[0], r.wall[1] - r.hole[1])), cut = (r: typeof p, j: number) => (j ? far(r) + (1 - far(r)) * ((j - 1) / 3) : 0);
    for (let j = 0; j < 4; j++) K.flat(j === 0 ? s.band : s.mat, at(p, cut(p, j), y), at(q, cut(q, j), y), at(q, cut(q, j + 1), y), at(p, cut(p, j + 1), y), down);
    const n = (r: typeof p) => V(-Math.cos(r.a) / s.rx, 0, -Math.sin(r.a) / s.rz).normalize(), P = (r: typeof p, h: number, o = 0) => { const m = n(r); return V(r.hole[0] + m.x * o, h, r.hole[1] + m.z * o); };
    // Long black air slots, else plain edge; light along the foot.
    const slot = Math.floor((i / N) * 8) % 2 === 0;
    if (wood && slot) { K.patch('o:tan', [P(p, y), P(q, y), P(q, y + 5), P(p, y + 5)], [n(p), n(q), n(q), n(p)]); K.patch('o:tan', [P(p, y + 20), P(q, y + 20), P(q, CEILING), P(p, CEILING)], [n(p), n(q), n(q), n(p)]); for (let h = 0; h < 5; h++) K.patch(h % 2 ? 'o:grille' : 'o:black', [P(p, y + 5 + h * 3), P(q, y + 5 + h * 3), P(q, y + 8 + h * 3), P(p, y + 8 + h * 3)], [n(p), n(q), n(q), n(p)]); }
    else K.patch('o:cream', [P(p, y), P(q, y), P(q, CEILING), P(p, CEILING)], [n(p), n(q), n(q), n(p)]);
    K.patch('o:led', [P(p, y + 0.2, 0.2), P(q, y + 0.2, 0.2), P(q, y + 0.2, 2.4), P(p, y + 0.2, 2.4)], [down, down, down, down]);
  }
}
/** Flat band on the ceiling round a shape with round ends. */
function band(K: Kit, mat: string, a: Vec3, b: Vec3, r0: number, r1: number, y0: number): void {
  const inn = stadium(a, b, r0, 22), out = stadium(a, b, r1, 22), N = inn.length, P = (p: [number, number], y: number) => V(p[0], y, p[1]), D = V(0, -1, 0);
  for (let i = 0; i < N; i++) { const j = (i + 1) % N, o = V(out[i][0] + out[j][0] - inn[i][0] - inn[j][0], 0, out[i][1] + out[j][1] - inn[i][1] - inn[j][1]).normalize(); K.flat(mat, P(inn[i], y0), P(inn[j], y0), P(out[j], y0), P(out[i], y0), D); K.flat(mat, P(out[i], y0), P(out[j], y0), P(out[j], CEILING), P(out[i], CEILING), o); K.flat(mat, P(inn[i], y0), P(inn[j], y0), P(inn[j], CEILING), P(inn[i], CEILING), o.clone().mulScalar(-1)); }
}
/** Round metal ornament on the ceiling. */
function medallion(K: Kit, x: number, z: number): void {
  const k = K.sub(x, CEILING, z), ring = (mat: string, r0: number, r1: number, y: number) => { k.turn(mat, [[r1, 0], [r1, y], [r0, y], [r0, 0]], 40, false, 0, TAU, -1); };
  ring('o:white', 104, 116, -5); ring('o:led', 100, 103, -1); ring('o:black', 78, 98, -4); ring('o:gold', 40, 46, -5); ring('o:cream', 8, 38, -7); ring('o:gold', 0.1, 8, -9);
  for (let i = 0; i < 24; i++) k.sub(0, 0, 0, 0, i * 15).box('o:black', 0, -2.5, 62, 2.2, 3, 34);
}

function hang(B: Batcher, x: number, z: number, [kind, , , yaw, y, w, h, id]: Hung): void {
  const K = Kit.at(B, x, 0, z, yaw);
  if (kind === 'art') K.picture(id!, 0, y, 0.9, w, h);
  else if (kind === 'topo') { K.box('o:black', 0, y, 0.8, w + 4, h + 4, 1.6); K.picture('topo', 0, y, 1.8, w, h); for (const s of [-1, 1]) K.box('o:led', s * (w / 2 + 3.2), y, 0.6, 1, h, 1); }
  else if (kind === 'niche') { K.panel('o:tan', 0, y, 0, w, h, 16, 2.2); K.outline('o:led', 0, y, 0, w + 2, h + 2, 17, 1.6, 1.2); }
  else if (kind === 'glass') {
    for (let i = 0; i < 4; i++) { const x = (i / 4 - 0.5) * w + 3, q = w / 4 - 6; for (const [a, b] of [[-0.48, -0.1], [-0.1, 0.3], [0.34, 0.48]]) K.flat('o:frost', V(x - 2, y + a * h, 0.7), V(x + q + 2, y + a * h, 0.7), V(x + q + 2, y + b * h, 0.7), V(x - 2, y + b * h, 0.7), V(0, 0, 1)); }
    for (let i = 0; i <= 4; i++) K.box('o:black', (i / 4 - 0.5) * w, y, 1.2, 3, h, 2.4, 60); for (const q of [-0.5, 0.32, 0.5]) K.box('o:black', 0, y + q * h, 1.2, w + 3, 3, 2.4, 60);
  } else if (kind === 'arches') for (const [x, R] of [[-26, 74], [34, 50]]) for (let i = 0; i < 4; i++) { const q = R - i * 12; if (q > 8) K.surf('o:tan', 18, 3, (u, v) => { const a = u * Math.PI, b = v * Math.PI, k = q + Math.cos(b) * 3; return V(x + Math.cos(a) * k, 6 + Math.sin(a) * k * 1.25, Math.sin(b) * 2.6); }, 1); }
  else {
    // Great rings in relief round a dark eye, light behind the outermost.
    const D = K.sub(0, y, 0, 90), ring = (mat: string, r0: number, r1: number, z: number) => D.turn(mat, [[r1, 0], [r1, z], [r0, z]], 48);
    ring('o:led', 90, 92.5, 0.8); [[72, 90, 2.4, 'o:cream'], [54, 72, 3.4, 'o:goldpaint'], [38, 54, 4.4, 'o:cream'], [24, 38, 5.2, 'o:goldpaint']].forEach(([a, b, z, m]) => ring(m as string, a as number, b as number, z as number)); D.turn('o:black', [[24, 5], [0, 1]], 40);
    for (let i = 0; i < 40; i++) for (const [R, z] of [[63, 3.4], [31, 5.2]]) { const a = (i / 40) * TAU; if (R > 40 || i % 2) K.sub(Math.sin(a) * R, y + Math.cos(a) * R, z, 0, 0, 45 - (a * 180) / Math.PI).box('o:gold', 0, 0, 0, 4.4, 4.4, 0.8); }
  }
}

export function dressOffice(B: Batcher, G: Glow, map: MapDef): void {
  const fit = FITS[map.name], K = Kit.at(B, 0, 0, 0, 0), X = (c: number) => (c - fit.at[0]) * 128, Z = (r: number) => (r - fit.at[1]) * 128;
  for (const p of map.pieces ?? []) DRAW[p.kind](Kit.at(B, p.x, 0, p.z, p.yaw), p, (s) => hash(p.x, p.z, s));
  for (const s of map.soffits ?? []) soffit(B, s);
  for (const h of fit.walls) hang(B, X(h[1]), Z(h[2]), h);
  // The lines of light round the panels wash the wall beside them.
  const WASH: RGB = [1, 0.74, 0.42];
  for (const [kind, c, r, yaw, y, w, h] of fit.walls) {
    const a = (yaw * Math.PI) / 180, at = (s: number, up: number, k: number) => G.lamp(V(X(c) + Math.cos(a) * s + Math.sin(a) * 9, up, Z(r) - Math.sin(a) * s + Math.cos(a) * 9), WASH, k);
    if (kind === 'niche') for (const s of [-1, 1]) for (const q of [-0.36, 0.06, 0.48]) at(s * (w / 2 + 5), y + q * h, 0.2);
    else if (kind === 'topo') for (const s of [-1, 1]) for (const q of [-0.3, 0.3]) at(s * (w / 2 + 7), y + q * h, 0.14);
    else if (kind === 'rings') for (let i = 0; i < 10; i++) at(Math.sin(i * 0.628) * 99, y + Math.cos(i * 0.628) * 99, 0.24);
  }
  for (const [c, r] of fit.medallions) medallion(K, X(c), Z(r));
  // The black and gold loop over the trees.
  const [c0, r0, c1, r1] = fit.loop, a = vec3(X(c0), 0, Z(r0)), b = vec3(X(c1), 0, Z(r1));
  band(K, 'o:black', a, b, 176, 182, CEILING - 4); band(K, 'o:gold', a, b, 182, 196, CEILING - 1.5); band(K, 'o:black', a, b, 196, 202, CEILING - 4);

  for (const { pos: { x, y, z }, kind } of map.lamps ?? []) {
    const k = K.sub(x, y + 8, z);
    if (kind === 'down') { k.turn('o:black', [[8, 0], [8, -1.2], [5.6, -1.2], [5, 1]], 14, false, 0, TAU, -1); k.turn('o:lens', [[5.4, -0.7], [0, -0.7]], 14, false, 0, TAU, -1); }
    else if (kind === 'spot') { k.bar('o:black', V(0, 0, 0), V(0, -5, 0), 0.8); k.turn('o:black', [[3.4, -16], [3.6, -5], [0, -5]], 12); k.turn('o:lens', [[3.1, -15.6], [0, -15.6]], 12, false, 0, TAU, -1); }
  }
  // Tracks for the spots, air slots in the side beams, light lines in the ceiling.
  for (const [c, r] of fit.tracks) K.box('o:black', X(c), CEILING - 6.6, Z(r), 3, 2, 270);
  for (const [c, r, s] of fit.slots) for (let i = 0; i < 6; i++) K.box(i % 2 ? 'o:grille' : 'o:black', X(c) + s * 0.6, 183 + i * 4, Z(r), 1.6, 4, 210);
  const line = (c0: number, r0: number, c1: number, r1: number) => K.box('o:led', (X(c0) + X(c1)) / 2, CEILING - 0.4, (Z(r0) + Z(r1)) / 2, Math.max(4, X(c1) - X(c0)), 0.8, Math.max(4, Z(r1) - Z(r0)));
  for (const [a0, b0, a1, b1] of fit.frames) { line(a0, b0, a1, b0); line(a0, b1, a1, b1); line(a0, b0, a0, b1); line(a1, b0, a1, b1); }
  for (const q of fit.lines) line(...q);
  // Frames round the doorways.
  for (const [c, r, along, n] of fit.doors) {
    const k = along ? K.sub(X(c + 1), 0, Z(r + 0.5)) : K.sub(X(c + 0.5), 0, Z(r + n / 2), 0, 90), w = n * 128;
    for (const s of [-1, 1]) { for (const e of [-1, 1]) k.box('o:black', e * (w / 2 - 1), 64, s * 64, 2, 128, 3); k.box('o:black', 0, 127, s * 64, w, 2, 3, 64); } k.box('o:led', 0, 127.6, 0, w - 30, 0.8, 4);
  }
}

// ---- Pictures and materials


function artSheet(device: pc.GraphicsDevice): pc.Texture {
  const c = document.createElement('canvas'); c.width = c.height = SHEET;
  const g = c.getContext('2d')!, INK = '#2b2623', HAND = '"Chalkboard SE", "Segoe Print", "Comic Sans MS", "Comic Neue", cursive', SANS = '"Avenir Next", "Segoe UI", "Helvetica Neue", Arial, sans-serif';
  const on = (id: keyof typeof ART, f: (w: number, h: number) => void) => { const [x, y, w, h] = ART[id]; g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineCap = g.lineJoin = 'round'; f(w, h); g.restore(); };
  const path = (w: number, f: () => void, col = INK) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); f(); g.stroke(); };
  const text = (s: string, x: number, y: number, size: number, col = INK, font = HAND, weight = 700) => { g.fillStyle = col; g.font = `${weight} ${size}px ${font}`; g.fillText(s, x, y); };
  const dot = (x: number, y: number, r: number, col = INK) => { g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
  /** One of the light bulbs that hang on the wall of the hall, with a small sign in it. */
  const bulb = (x: number, y: number, r: number, word: string, sign: (x: number, y: number, s: number) => void, rays = false) => {
    path(7, () => { g.moveTo(x, 0); g.lineTo(x, y - r * 2.2); }); path(6, () => { for (let i = 0; i < 5; i++) { const q = y - r * 2.2 + i * r * 0.22; g.moveTo(x - r * 0.26, q + r * 0.1); g.bezierCurveTo(x - r * 0.1, q - r * 0.1, x + r * 0.3, q - r * 0.05, x + r * 0.26, q + r * 0.12); } });
    path(7, () => { g.moveTo(x - r * 0.24, y - r * 1.12); g.bezierCurveTo(x - r * 0.3, y - r * 0.9, x - r, y - r * 0.8, x - r, y); g.arc(x, y, r, Math.PI, 0, true); g.bezierCurveTo(x + r, y - r * 0.8, x + r * 0.3, y - r * 0.9, x + r * 0.24, y - r * 1.12); g.closePath(); });
    sign(x, y - r * 0.18, r * 0.4); text(word, x, y + r * 0.5, r * 0.36);
    if (rays) path(8, () => { for (let i = 0; i < 9; i++) { const a = 0.35 + (i / 8) * (Math.PI * 1.55) - 0.55; g.moveTo(x + Math.cos(a) * r * 1.22, y + Math.sin(a) * r * 1.22); g.lineTo(x + Math.cos(a) * r * 1.5, y + Math.sin(a) * r * 1.5); } });
  };
  const man = (x: number, y: number, s: number) => { dot(x, y - s * 0.62, s * 0.24); g.fillRect(x - s * 0.22, y - s * 0.32, s * 0.44, s * 0.66); g.fillRect(x - s * 0.2, y + s * 0.3, s * 0.16, s * 0.6); g.fillRect(x + s * 0.04, y + s * 0.3, s * 0.16, s * 0.6); };
  on('bulbs', () => {
    bulb(150, 330, 88, 'Goals', (x, y, s) => { for (const k of [1, 0.6]) path(6, () => { g.arc(x, y, s * k, 0, TAU); }); dot(x, y, s * 0.2); });
    bulb(480, 400, 112, 'Success', (x, y, s) => { man(x, y - s * 0.1, s * 0.85); path(6, () => { g.moveTo(x - s, y + s * 0.7); g.lineTo(x + s, y + s * 0.7); }); }, true);
    bulb(800, 270, 84, 'Growth', (x, y, s) => { [0.4, 0.8, 1.25].forEach((k, i) => g.fillRect(x - s * 0.85 + i * s * 0.6, y + s * 0.6 - s * k, s * 0.42, s * k)); });
    bulb(1080, 480, 100, 'Idea', (x, y, s) => { dot(x, y - s * 0.2, s * 0.6); g.fillRect(x - s * 0.24, y + s * 0.42, s * 0.48, s * 0.4); });
    bulb(1370, 330, 94, 'Research', (x, y, s) => { path(8, () => { g.arc(x - s * 0.1, y - s * 0.15, s * 0.6, 0, TAU); g.moveTo(x + s * 0.35, y + s * 0.3); g.lineTo(x + s * 0.9, y + s * 0.85); }); });
    bulb(1650, 460, 128, 'Team Work', (x, y, s) => { for (const [k, q] of [[-0.75, 0.75], [0.75, 0.75], [0, 1]]) man(x + k * s, y, s * q); });
    bulb(1920, 300, 92, 'Strategy', (x, y, s) => { for (const [a, b] of [[-0.6, -0.5], [0.6, -0.4], [0, 0.55]]) dot(x + a * s, y + b * s, s * 0.32); path(7, () => { g.moveTo(x - s * 0.6, y - s * 0.5); g.lineTo(x, y + s * 0.55); g.lineTo(x + s * 0.6, y - s * 0.4); }); });
  });
  on('topo', (w, h) => {
    g.fillStyle = '#b3aaa3'; g.fillRect(0, 0, w, h);
    for (let i = -14; i < 34; i++) path(1.8, () => { for (let x = -10; x <= w + 10; x += 8) { const y = i * 24 + Math.sin(x * 0.009 + i * 0.13) * 62 + Math.sin(x * 0.021 - i * 0.09) * 26 + 40 * Math.exp(-(((x - 390) / 120) ** 2)) * Math.sin(i * 0.5); if (x < 0) g.moveTo(x, y); else g.lineTo(x, y); } }, 'rgba(70,62,58,.75)');
  });
  const poster = (from: string, to: string, lines: string[], draw: (w: number, h: number) => void) => (w: number, h: number) => { const d = g.createLinearGradient(0, 0, w * 0.4, h); d.addColorStop(0, from); d.addColorStop(1, to); g.fillStyle = d; g.fillRect(0, 0, w, h); draw(w, h); lines.forEach((t, i) => text(t, w / 2, h * 0.74 + i * 50, 40, '#f4eee4', SANS, 600)); };
  on('poster1', poster('#17191f', '#3b241c', ['Love what', 'you do.'], (w, h) => { for (let i = 0; i < 9; i++) path(9 - i * 0.6, () => { g.arc(w / 2, h * 0.36, 26 + i * 17, i * 0.7, i * 0.7 + 4.4); }, `hsl(${18 + i * 5} 85% ${62 - i * 3}%)`); dot(w / 2, h * 0.36, 14, '#ffe2a8'); }));
  on('poster2', poster('#10151d', '#2a3442', ['Do great', 'work.'], (w, h) => { [['#c9a064', 0], ['#a9764a', 1], ['#e6d3b0', 2]].forEach(([col, i]) => { g.fillStyle = col as string; const k = Number(i); g.beginPath(); g.moveTo(50 + k * 95, h * 0.6); g.lineTo(150 + k * 95, h * (0.16 + 0.1 * ((k + 1) % 2))); g.lineTo(255 + k * 72, h * 0.6); g.fill(); }); dot(w * 0.76, h * 0.17, 28, '#f3ead8'); }));
  on('success', (w, h) => { for (const [r, a, b, col] of [[170, 0.2, 2.4, '#e9b13c'], [170, 2.5, 4.1, '#3b8f98'], [170, 4.2, 6.3, '#d5573b'], [126, 1, 3.6, '#4aa3a0'], [126, 3.8, 6.9, '#e58a3a']] as const) path(28, () => { g.arc(w / 2, h / 2, r, a, b); }, col); g.fillStyle = 'rgba(244,240,232,.94)'; g.fillRect(24, h / 2 - 48, w - 48, 96); text('SUCCESS', w / 2, h / 2 + 4, 92, '#2d3340', SANS, 800); });
  on('world', (w, h) => { text('“ WE ARE CHANGING THE', w / 2, h * 0.34, 78); text('WORLD WITH TECHNOLOGY ”', w / 2, h * 0.68, 70); });
  on('future', (w) => { ['THE FUTURE', 'DEPENDS ON', 'WHAT WE DO TODAY'].forEach((t, i) => text(t, w / 2, 100 + i * 150, [128, 116, 98][i], '#4a372a', SANS, 700)); });
  on('name', (w, h) => { path(9, () => { g.arc(150, h / 2, 74, 0, TAU); g.moveTo(150, h / 2 - 104); g.lineTo(150, h / 2 + 104); g.moveTo(46, h / 2); g.lineTo(254, h / 2); }, '#5e4020'); text('SANDLINE', w * 0.6, h * 0.42, 128, '#5e4020', SANS, 800); text('S T U D I O   F L O O R', w * 0.6, h * 0.76, 46, '#4a3421', SANS, 600); });
  return texture(device, 'office-art', c, false);
}

function texture(device: pc.GraphicsDevice, name: string, c: HTMLCanvasElement, repeat: boolean): pc.Texture {
  const at = repeat ? pc.ADDRESS_REPEAT : pc.ADDRESS_CLAMP_TO_EDGE, t = new pc.Texture(device, { name, width: c.width, height: c.height, format: pc.PIXELFORMAT_SRGBA8, mipmaps: true, anisotropy: 8, minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR, addressU: at, addressV: at });
  t.setSource(c);
  return t;
}
function canvas(w: number, h: number, f: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d')!); return c; }

/** Four desktops: code, a drawing program, charts, a chat. */
const screens = () => canvas(1024, 1024, (g) => {
  const R = (i: number) => hash(i, 11, 3), box = (c: string, x: number, y: number, w: number, h: number) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const pane = (i: number, f: () => void) => { g.save(); g.translate((i % 2) * 512, Math.floor(i / 2) * 512); g.beginPath(); g.rect(0, 0, 512, 512); g.clip(); f(); g.restore(); };
  pane(0, () => { box('#1b1e27', 0, 0, 512, 512); box('#12141b', 0, 0, 96, 512); box('#2a2e3a', 0, 0, 512, 28); for (let i = 0; i < 26; i++) { let x = 112 + (Math.floor(R(i) * 4) * 18); for (let k = 0; k < 4 && x < 430; k++) { const w = 20 + R(i * 7 + k) * 70; box(['#7aa2f7', '#c3e88d', '#f78c6c', '#a9b1d6', '#c792ea'][Math.floor(R(i * 3 + k) * 5)], x, 44 + i * 18, w, 8); x += w + 10; } } for (let i = 0; i < 14; i++) box('#4a5068', 12, 44 + i * 24, 40 + R(i) * 38, 7); });
  pane(1, () => { box('#e9e9ec', 0, 0, 512, 512); box('#2b2b30', 0, 0, 512, 34); box('#f8f8fa', 0, 34, 88, 478); box('#f8f8fa', 414, 34, 98, 478); for (let i = 0; i < 3; i++) { box('#fff', 108 + i * 100, 80, 86, 180); box(['#d5a76a', '#3a6ea5', '#d5573b'][i], 108 + i * 100, 80, 86, 70); for (let k = 0; k < 5; k++) box('#c9c9d0', 116 + i * 100, 164 + k * 16, 40 + R(i * 5 + k) * 30, 6); } box('#fff', 108, 290, 286, 150); box('#8a6433', 122, 306, 120, 118); });
  pane(2, () => { box('#f4f1ec', 0, 0, 512, 512); box('#3f342b', 0, 0, 70, 512); for (let i = 0; i < 3; i++) box('#fff', 90 + i * 138, 24, 124, 84); for (let i = 0; i < 10; i++) { const h = 40 + R(i + 4) * 150; box(i % 2 ? '#c9a064' : '#8a6433', 104 + i * 38, 330 - h, 24, h); } g.strokeStyle = '#3b8f98'; g.lineWidth = 5; g.beginPath(); for (let i = 0; i < 12; i++) g.lineTo(96 + i * 36, 450 - R(i + 30) * 80); g.stroke(); });
  pane(3, () => { box('#fff', 0, 0, 512, 512); box('#eef1f5', 0, 0, 150, 512); for (let i = 0; i < 9; i++) { g.fillStyle = ['#d5573b', '#3a6ea5', '#c9a064', '#4aa3a0'][i % 4]; g.beginPath(); g.arc(28, 40 + i * 54, 15, 0, TAU); g.fill(); box('#b5bcc8', 54, 34 + i * 54, 40 + R(i) * 45, 8); } for (let i = 0; i < 8; i++) { const own = i % 3 === 1, w = 120 + R(i + 9) * 130; box(own ? '#cfe3f7' : '#eceff3', own ? 494 - w : 168, 26 + i * 58, w, 40); } });
});
/** Small bright leaves. */
const sprig = () => canvas(256, 256, (g) => { for (let i = 0; i < 90; i++) { const x = 128 + (hash(i, 1, 1) - 0.5) * 196, y = 128 + (hash(i, 2, 2) - 0.5) * 196, r = 13 + hash(i, 3, 3) * 10, l = 0.35 + 0.65 * (i / 90), y1 = hash(i, 6, 6); if (Math.hypot(x - 128, y - 128) > 108) continue; g.save(); g.translate(x, y); g.rotate(hash(i, 4, 4) * TAU); g.fillStyle = `rgb(${Math.round((46 + 80 * y1) * l + 20)},${Math.round((112 + 56 * y1) * l + 20)},${Math.round(40 * l + 12)})`; g.beginPath(); g.ellipse(0, 0, r, r * 0.55, 0, 0, TAU); g.fill(); g.strokeStyle = 'rgba(215,235,150,.35)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(-r, 0); g.lineTo(r, 0); g.stroke(); g.restore(); } });
/** Split leaf, stem at the top of the picture. */
const split = () => canvas(256, 320, (g) => {
  const d = g.createLinearGradient(0, 0, 256, 0); d.addColorStop(0, '#1f5a2c'); d.addColorStop(0.49, '#2f7a3a'); d.addColorStop(0.51, '#276b33'); d.addColorStop(1, '#174a24'); g.fillStyle = d;
  g.beginPath(); g.moveTo(128, 34); g.bezierCurveTo(60, -20, -10, 60, 10, 150); g.bezierCurveTo(24, 230, 90, 280, 128, 316); g.bezierCurveTo(166, 280, 232, 230, 246, 150); g.bezierCurveTo(266, 60, 196, -20, 128, 34); g.fill();
  g.globalCompositeOperation = 'destination-out'; for (const s of [-1, 1]) for (let i = 0; i < 4; i++) { const y = 92 + i * 48; g.beginPath(); g.moveTo(128 + s * 140, y + 20); g.quadraticCurveTo(128 + s * 80, y - 4, 128 + s * 40, y - 16); g.quadraticCurveTo(128 + s * 84, y + 12, 128 + s * 140, y + 38); g.fill(); }
  g.globalCompositeOperation = 'source-atop'; g.strokeStyle = 'rgba(160,205,130,.65)'; g.lineWidth = 4; g.beginPath(); g.moveTo(128, 30); g.lineTo(128, 312); g.stroke(); g.lineWidth = 2; for (const s of [-1, 1]) for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(128, 60 + i * 46); g.quadraticCurveTo(128 + s * 60, 58 + i * 46, 128 + s * 112, 92 + i * 46); g.stroke(); }
});
/** Upright ribs in glass. */
const ribs = () => canvas(256, 64, (g) => { for (let x = 0; x < 256; x++) { const p = Math.sin(((x % 16) / 16) * Math.PI), v = 196 + 56 * p; g.fillStyle = `rgba(${v},${v + 4},${v + 6},${0.34 + 0.4 * (1 - p)})`; g.fillRect(x, 0, 1, 64); } });

/** Materials only this map uses; every name starts with "o:". */
export function officeMaterials(device: pc.GraphicsDevice, set: Map<string, pc.StandardMaterial>): Map<string, pc.StandardMaterial> {
  const out = new Map<string, pc.StandardMaterial>(), weave = set.get('fabric')?.normalMap ?? null;
  const mk = (name: string, rgb: [number, number, number], gloss: number, more: (m: pc.StandardMaterial) => void = () => {}) => { const m = new pc.StandardMaterial(); m.name = `o:${name}`; m.diffuse = new pc.Color(...rgb); m.useMetalness = true; m.metalness = 0; m.gloss = gloss; more(m); m.update(); out.set(m.name, m); };
  const cloth = (k: number) => (m: pc.StandardMaterial) => { if (!weave) return; m.normalMap = weave; m.normalMapTiling = new pc.Vec2(k, k); m.bumpiness = 0.7; };
  const metal = (m: pc.StandardMaterial) => { m.metalness = 1; };
  mk('black', [0.1, 0.1, 0.105], 0.5); mk('gloss', [0.05, 0.05, 0.055], 0.86); mk('dark', [0.035, 0.037, 0.042], 0.9); mk('grille', [0.22, 0.22, 0.22], 0.4);
  mk('white', [0.93, 0.92, 0.9], 0.74); mk('stone', [0.9, 0.88, 0.84], 0.5); mk('cream', [0.9, 0.85, 0.76], 0.3); mk('grey', [0.6, 0.6, 0.61], 0.38); mk('tan', [0.69, 0.575, 0.46], 0.42); mk('trunk', [0.56, 0.46, 0.37], 0.5); mk('goldpaint', [0.8, 0.7, 0.54], 0.4);
  mk('cloth', [0.12, 0.12, 0.13], 0.22, cloth(3)); mk('velvet', [0.09, 0.14, 0.5], 0.3, cloth(3)); mk('soil', [0.18, 0.13, 0.1], 0.1); mk('stem', [0.3, 0.45, 0.2], 0.3);
  mk('book1', [0.55, 0.2, 0.15], 0.3); mk('book2', [0.16, 0.3, 0.42], 0.3); mk('book3', [0.72, 0.6, 0.38], 0.3); mk('frost', [0.8, 0.84, 0.85], 0.62);
  mk('gold', [0.88, 0.74, 0.5], 0.9, metal); mk('silver', [0.82, 0.82, 0.83], 0.88, metal);
  const cut = (t: pc.Texture) => (m: pc.StandardMaterial) => { m.diffuseMap = m.opacityMap = t; m.opacityMapChannel = 'a'; m.alphaTest = 0.45; m.cull = pc.CULLFACE_NONE; };
  mk('bush', [1, 1, 1], 0.4, cut(texture(device, 'sprig', sprig(), false))); mk('plant', [1, 1, 1], 0.55, cut(texture(device, 'split-leaf', split(), false)));
  const clear = (t: pc.Texture) => (m: pc.StandardMaterial) => { m.diffuseMap = m.opacityMap = t; m.opacityMapChannel = 'a'; m.blendType = pc.BLEND_NORMAL; m.depthWrite = false; };
  mk('art', [1, 1, 1], 0.3, clear(artSheet(device))); mk('fluted', [1, 1, 1], 0.8, clear(texture(device, 'ribs', ribs(), true)));
  const shine = (name: string, rgb: [number, number, number], k: number, map?: pc.Texture) => { const m = new pc.StandardMaterial(); m.name = `o:${name}`; m.useLighting = false; m.diffuse = new pc.Color(0, 0, 0); m.emissive = new pc.Color(...rgb); m.emissiveIntensity = k; if (map) m.emissiveMap = map; pinUnlit(m); m.update(); out.set(m.name, m); };
  shine('led', [1, 0.93, 0.8], 3.2); shine('lens', [1, 0.96, 0.88], 3.6); shine('screens', [1, 1, 1], 1, texture(device, 'desktops', screens(), false));
  return out;
}
