import * as pc from 'playcanvas';
import type { MapDef } from '@sandline/shared/map/types.ts';
import { hash } from './decor.ts';
import { type Glow, PIC, type RGB } from './glow.ts';
import type { Theme } from './themes.ts';

/** What stands beyond the walls of a map, for the eye only. */
export function buildBackdrop(G: Glow, map: MapDef, look: Theme): void {
  if (!look.beyond) return;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const b of map.brushes) { x0 = Math.min(x0, b.min.x); z0 = Math.min(z0, b.min.z); x1 = Math.max(x1, b.max.x); z1 = Math.max(z1, b.max.z); }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hx = (x1 - x0) / 2, hz = (z1 - z0) / 2, sun = map.sunDir, V = (x: number, y: number, z: number) => new pc.Vec3(x, y, z);
  /** `n` places around the map, `out` beyond its edge. */
  const around = (n: number, out: number, spread: number, seed: number, f: (x: number, z: number, r: (salt: number) => number, a: number) => void) => {
    for (let i = 0; i < n; i++) {
      const r = (salt: number) => hash(i * 13 + seed, seed * 7, salt), a = ((i + r(1) * 0.7) / n) * 2 * Math.PI, d = out + r(2) * spread, c = Math.cos(a), s = Math.sin(a), k = 1 / Math.max(Math.abs(c) / (hx + d), Math.abs(s) / (hz + d));
      f(cx + c * k, cz + s * k, r, a);
    }
  };
  /** Ridge of peaks right round the map. */
  const ridge = (radius: number, low: number, high: number, foot: RGB, peak: RGB, seed: number) => {
    const N = 72, h = (i: number) => low + (high - low) * (0.6 * hash(((i % N) + N) % N, seed, 1) + 0.4 * hash(Math.floor((((i % N) + N) % N) / 4), seed, 2));
    for (let i = 0; i < N; i++) {
      const at = (q: number, y: number, k = 1) => V(cx + Math.cos((q / N) * 2 * Math.PI) * radius * k, y, cz + Math.sin((q / N) * 2 * Math.PI) * radius * k), l = 0.6 + 0.5 * hash(i, seed, 5), m = (h(i) + h(i + 1)) * 0.34;
      G.quad(at(i, -200, 0.86), at(i + 1, -200, 0.86), at(i + 1, m, 0.93), at(i, m, 0.93), PIC.solid, foot, l);
      G.quad(at(i, m, 0.93), at(i + 1, m, 0.93), at(i + 1, h(i + 1)), at(i, h(i)), PIC.solid, peak, l * (0.85 + 0.3 * hash(i, seed, 6)));
    }
  };
  /** A tree as two crossed pictures. */
  const plant = (x: number, z: number, w: number, h: number, pic: number, c: RGB, a: number) => { for (const q of [a, a + Math.PI / 2]) { const u = Math.cos(q) * w / 2, v = Math.sin(q) * w / 2; G.quad(V(x - u, -20, z - v), V(x + u, -20, z + v), V(x + u, h, z + v), V(x - u, h, z - v), pic, c); } };
  const bar = (a: pc.Vec3, b: pc.Vec3, w: number, c: RGB) => {
    const d = b.clone().sub(a).normalize(), s = new pc.Vec3().cross(d, Math.abs(d.y) > 0.9 ? pc.Vec3.RIGHT : pc.Vec3.UP).normalize().mulScalar(w / 2), t = new pc.Vec3().cross(d, s).normalize().mulScalar(w / 2);
    for (const q of [s, t]) G.quad(a.clone().sub(q), a.clone().add(q), b.clone().add(q), b.clone().sub(q), PIC.solid, c);
  };

  if (look.beyond === 'jungle') {
    const pyramid = (x: number, z: number, w: number, h: number, tiers: number) => {
      const stone: RGB = [0.42, 0.44, 0.33];
      for (let i = 0; i < tiers; i++) { const k = 1 - i / (tiers + 1.6), s = h / tiers; G.block(x, i * s + s / 2, z, w * k, s, w * k, [stone[0] * (0.8 + (i % 2) * 0.12), stone[1] * (0.85 + (i % 2) * 0.12), stone[2] * 0.85], sun); }
      G.block(x, h / 2, z + w * 0.24, w * 0.16, h, w * 0.5, [0.5, 0.5, 0.4], sun);
      G.block(x, h + 60, z, w * 0.24, 120, w * 0.2, stone, sun); G.block(x, h + 135, z, w * 0.3, 34, w * 0.26, [0.36, 0.42, 0.26], sun);
      G.quad(V(x - 40, h + 5, z + w * 0.1 + 2), V(x + 40, h + 5, z + w * 0.1 + 2), V(x + 40, h + 95, z + w * 0.1 + 2), V(x - 40, h + 95, z + w * 0.1 + 2), PIC.glyph, [0.1, 1, 0.78], 1.4);
    };
    pyramid(cx + 260, z0 - 1500, 2300, 1350, 9); pyramid(x1 + 1500, cz + 700, 1300, 760, 7); pyramid(x0 - 1300, cz - 900, 1100, 640, 6);
    ridge(6400, 500, 1500, [0.3, 0.42, 0.34], [0.36, 0.5, 0.42], 5);
    around(60, 130, 260, 4, (x, z, r, a) => { const h = 480 + r(3) * 420, l = 0.62 + r(4) * 0.4; plant(x, z, h * (0.85 + r(5) * 0.4), h, PIC.tree, [l * (0.8 + r(6) * 0.3), l, l * 0.8], a); });
    around(80, 620, 900, 5, (x, z, r, a) => { const h = 700 + r(3) * 600, l = 0.5 + r(4) * 0.35; plant(x, z, h * (0.85 + r(5) * 0.4), h, PIC.tree, [l * 0.85, l, l * 0.9], a); });
  } else {
    ridge(5600, 700, 2100, [0.09, 0.14, 0.21], [0.36, 0.47, 0.6], 9); ridge(8600, 1700, 3400, [0.08, 0.13, 0.2], [0.26, 0.36, 0.5], 10);
    around(64, 120, 260, 6, (x, z, r, a) => { const h = 430 + r(3) * 330, l = 0.34 + r(4) * 0.2; plant(x, z, h * 0.5, h, PIC.pine, [l * 0.85, l, l * 1.2], a); });
    around(90, 560, 900, 7, (x, z, r, a) => { const h = 560 + r(3) * 420, l = 0.24 + r(4) * 0.16; plant(x, z, h * 0.5, h, PIC.pine, [l * 0.8, l, l * 1.25], a); });
    for (const [x, z] of [[x1 + 420, z0 - 260], [x0 - 520, cz + 300]]) {
      for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { bar(V(x + i * 70, 0, z + j * 70), V(x + i * 10, 1250, z + j * 10), 9, [0.2, 0.22, 0.26]); for (let y = 0; y < 10; y++) { const k = (q: number) => 70 - q * 6; bar(V(x + i * k(y), y * 125, z + j * k(y)), V(x + (i === j ? i : -i) * k(y + 1), (y + 1) * 125, z + (i === j ? -j : j) * k(y + 1)), 5, [0.17, 0.19, 0.23]); } }
      for (const y of [640, 1250]) G.block(x, y + 10, z, 26, 26, 26, [3, 0.12, 0.08], sun);
    }
  }
}
