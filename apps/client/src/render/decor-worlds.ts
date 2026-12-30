import * as pc from 'playcanvas';
import type { MapDef } from '@sandline/shared/map/types.ts';
import { type CollisionWorld, createTrace } from '@sandline/shared/physics/world.ts';
import { vec3 } from '@sandline/shared/math/vec3.ts';
import { type Batcher, frame, hash, SEG } from './decor.ts';
import { between } from './decor-industrial.ts';
import { type Glow, PIC, type RGB } from './glow.ts';
import { themeOf } from './themes.ts';
import type { groundAt } from './floor.ts';

/**
 * Dressing for the temple and polar maps. Same rules as in decor.ts: out of reach (140 units up), flush with
 * the wall (3 units) or ankle-high, so that it never disagrees with collision in a way a player can feel.
 */
type Vec = [number, number, number];
interface Spot {
  /** Foot of the wall in the middle of a piece SEG long; `t` along the wall, `n` out of it. */
  o: pc.Vec3; t: pc.Vec3; n: pc.Vec3;
  F(local: Vec, size: Vec, tilt?: number): pc.Mat4;
  P(along: number, up: number, out: number): pc.Vec3;
  r(salt: number): number;
  /** Free wall above the foot, and whether that is the wall's own top. */
  top: number; open: boolean;
  /** A site letter is painted here. */
  sign: boolean;
  /** Same for all pieces of one building. */
  house: number;
  mat: string;
}

function* spots(map: MapDef, world: CollisionWorld, ground: ReturnType<typeof groundAt>): Generator<Spot> {
  const tr = createTrace(), zero = vec3(), walls = themeOf(map).walls, solid = (p: pc.Vec3) => world.testPosition(vec3(p.x, p.y, p.z), zero, zero, tr);
  for (const { min, max, material: mat, invisible } of map.brushes) {
    if (invisible || !walls.has(mat) || min.y > 0 || max.y < 200) continue;
    const dx = max.x - min.x, dz = max.z - min.z, house = hash(min.x + max.x, min.z + max.z, 99);
    for (const [nx, nz, len] of [[1, 0, dz], [-1, 0, dz], [0, 1, dx], [0, -1, dx]]) for (let i = 0; i < Math.floor(len / SEG); i++) {
      const s = (i + 0.5) * SEG, n = new pc.Vec3(nx, 0, nz), t = new pc.Vec3(nz, 0, -nx), o = new pc.Vec3(nx > 0 ? max.x : nx < 0 ? min.x : nz > 0 ? min.x + s : max.x - s, 0, nz > 0 ? max.z : nz < 0 ? min.z : nx > 0 ? max.z - s : min.z + s);
      const floor = ground(o.x + nx * 24, o.z + nz * 24);
      if (!floor?.level) continue;
      o.y = floor.y;
      const P = (a: number, y: number, d: number) => new pc.Vec3(o.x + t.x * a + nx * d, o.y + y, o.z + t.z * a + nz * d);
      if (solid(P(0, 60, 6)) || solid(P(0, 116, 6))) continue;
      const end = max.y - o.y;
      let top = 120;
      while (top < end - 8 && !solid(P(0, top + 8, 6)) && !solid(P(-50, top + 8, 6)) && !solid(P(50, top + 8, 6))) top += 8;
      yield {
        o, t, n, P, top, open: top >= end - 8, mat, house, sign: (map.signs ?? []).some((k) => Math.hypot(k.x - o.x, k.z - o.z) < 112),
        r: (salt) => hash(o.x, o.z, salt), F: (local, size, tilt = 0) => frame(o, t, n, local, size, tilt),
      };
    }
  }
}

/** Low wedge against the foot of a wall. */
function drift(B: Batcher, mat: string, { P }: Spot, h: number, d: number): void {
  const L = SEG / 2 - 4;
  B.quad(mat, P(-L, h, 0), P(-L, 0, d), P(L, 0, d), P(L, h, 0));
  for (const s of [-L, L]) { B.quad(mat, P(s, 0, 0), P(s, 0, d), P(s, h, 0), P(s, h, 0)); B.quad(mat, P(s, 0, 0), P(s, h, 0), P(s, 0, d), P(s, 0, d)); }
}

const WHITE: RGB = [1, 1, 1];

/** Vines, roots, broken walls, stone faces and fire. */
export function dressTemple(B: Batcher, G: Glow, map: MapDef, world: CollisionWorld, ground: ReturnType<typeof groundAt>): void {
  const teal: RGB = [0.1, 1, 0.78], fire: RGB = [1, 0.48, 0.14];
  for (const w of spots(map, world, ground)) {
    const { F, P, r, top, sign } = w, high = w.open && top >= 230;
    if (r(6) < 0.6) drift(B, 'moss', w, 5 + r(7) * 6, 16 + r(8) * 20);
    if (r(9) < 0.3) for (const s of [-1, 1]) { const x = s * (14 + r(10) * 34); B.quad('leaf', P(x - 16, 0, 15), P(x + 16, 0, 15), P(x + 14, 24, 2), P(x - 14, 24, 2)); }
    if (high) {
      // The top has crumbled: blocks still stand here and there.
      for (const x of [-44, 0, 44]) if (r(x + 60) < 0.55) { const h = 12 + r(x + 61) * 34; B.box('ruin', F([x, top + h / 2, -22], [38, h, 38])); }
      if (!sign && r(1) < 0.62) for (let i = 0, n = 2 + Math.floor(r(2) * 4); i < n; i++) {
        const x = (hash(w.o.x + i * 7, w.o.z, 3) - 0.5) * 112, len = 60 + hash(w.o.x, w.o.z + i * 7, 4) * (top - 110), half = 8 + hash(w.o.x + i, w.o.z - i, 5) * 9, d = 2 + i * 0.3;
        B.quad('leaf', P(x - half, top - len * 0.7, d), P(x + half, top - len * 0.7, d), P(x + half * 1.3, top + 4, d + 3), P(x - half * 1.3, top + 4, d + 3));
        B.quad('leaf', P(x - half * 0.3, top - len, d), P(x + half * 0.3, top - len, d), P(x + half, top - len * 0.7, d), P(x - half, top - len * 0.7, d));
      }
      if (r(11) < 0.13) { let a = P(r(12) * 60 - 30, top + 2, -6); for (let i = 1; i <= 6; i++) { const b = P((hash(w.o.x + i * 3, w.o.z, 13) - 0.5) * 84, top * (1 - i / 6), 2.2); B.cylinder('door', between(a, b, 7 - i * 0.7), 6); a = b; } }
    }
    if (sign) continue;
    const k = r(14);
    if (high && k < 0.11) {
      // A face, older than the city.
      const y = 200;
      B.box('ruin', F([0, y, 3], [96, 100, 6])); B.box('glyph', F([0, y + 42, 7], [104, 18, 14])); B.box('ruin', F([0, y + 24, 9], [84, 9, 12])); B.box('ruin', F([0, y - 2, 10], [17, 42, 14])); B.box('void', F([0, y - 30, 6.3], [54, 15, 0.6]));
      for (const x of [-18, -6, 6, 18]) B.box('ruin', F([x, y - 27, 7.5], [7, 9, 3])); for (const x of [-52, 52]) B.box('glyph', F([x, y - 4, 5], [15, 56, 10]));
      for (const x of [-24, 24]) { B.box('void', F([x, y + 9, 6.3], [24, 15, 0.6])); G.disc(F([x, y + 9, 7], [12, 12, 0.6]), teal, 2.2); }
      G.lamp(P(0, y + 6, 30), teal, 1.3);
    } else if (k < 0.2 && w.mat === 'glyph') { G.face(F([0, 104, 0.6], [62, 62, 0.6]), PIC.glyph, teal, 1.25); G.lamp(P(0, 104, 24), teal, 0.9); }
    else if (k < 0.36 && top > 170) {
      B.cylinder('steel', between(P(0, 140, 0), P(0, 152, 13), 3), 6); B.cylinder('steel', F([0, 156, 13], [11, 8, 11]), 8);
      G.quad(P(-7, 158, 13), P(7, 158, 13), P(7, 182, 13), P(-7, 182, 13), PIC.flame, WHITE, 2); G.quad(P(0, 158, 6), P(0, 158, 20), P(0, 182, 20), P(0, 182, 6), PIC.flame, WHITE, 2);
      G.lamp(P(0, 172, 26), fire, 1.5);
    }
  }
}

/** Snow on everything that lies still, and icicles. Comes on top of the steelworks' dressing. */
export function dressPolar(B: Batcher, map: MapDef, world: CollisionWorld, ground: ReturnType<typeof groundAt>): void {
  const tr = createTrace(), zero = vec3();
  for (const w of spots(map, world, ground)) {
    const { P, r, top } = w;
    if (!w.open) continue;
    if (r(31) < 0.75) drift(B, 'snow', w, 9 + r(32) * 9, 26 + r(33) * 26);
    if (r(34) < 0.6) for (let i = 0, n = 3 + Math.floor(r(35) * 5); i < n; i++) {
      const x = (hash(w.o.x + i * 5, w.o.z, 36) - 0.5) * 118, len = 7 + hash(w.o.x, w.o.z + i * 5, 37) * 24, y = top - 9, tip = P(x, y - len, 1.8);
      const a = P(x - 1.9, y, 0.4), b = P(x, y, 4), c = P(x + 1.9, y, 0.4);
      B.quad('ice', tip, b, a, a); B.quad('ice', tip, c, b, b);
    }
  }
  for (const b of map.brushes) {
    const wagon = /^(red|green|blue)$/.test(b.material);
    if (b.invisible || (b.material !== 'crate' && !wagon)) continue;
    const x = (b.min.x + b.max.x) / 2, z = (b.min.z + b.max.z) / 2, y = b.max.y + (wagon ? 4 : 0);
    if (world.testPosition(vec3(x, y + 6, z), zero, zero, tr) || world.trace(vec3(x, y + 6, z), vec3(x, 600, z), zero, zero, tr).fraction < 1) continue;
    const h = 2.6, m = new pc.Mat4().setTRS(new pc.Vec3(x, y + h / 2, z), new pc.Quat(), new pc.Vec3(b.max.x - b.min.x + 1.5, h, b.max.z - b.min.z + 1.5));
    B.box('snow', m);
  }
}
