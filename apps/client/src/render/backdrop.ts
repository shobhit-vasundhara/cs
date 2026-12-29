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

  if (look.beyond === 'city') {
    const tower = (x: number, z: number, r: (s: number) => number, w: number, h: number, dim: number) => {
      const C = 170, n = Math.max(2, Math.round(w / C)), m = Math.max(3, Math.round(h / C)), pic = r(5) < 0.55 ? PIC.windows : PIC.offices, k = dim * (0.5 + r(6) * 0.5), W = (n * C) / 2, H = m * C;
      const tint: RGB = r(7) < 0.3 ? [1, 0.7, 0.9] : r(7) < 0.6 ? [0.75, 0.9, 1] : [1, 0.92, 0.8];
      for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        // Only the sides that can be seen from the map.
        if (nx * (cx - x) + nz * (cz - z) < 0) continue;
        const P = (i: number, y: number, o = 0) => V(x + nx * (W + o) + nz * (i * C - W), y, z + nz * (W + o) - nx * (i * C - W));
        for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) G.quad(P(i, j * C - 60), P(i + 1, j * C - 60), P(i + 1, (j + 1) * C - 60), P(i, (j + 1) * C - 60), pic, tint, k);
        const c = ([[1, 0.12, 0.5], [0.1, 0.65, 1], [0.6, 0.25, 1], [1, 0.45, 0.12]] as RGB[])[Math.floor(r(8) * 4)];
        if (r(9) < 0.5) for (const i of [0, n]) G.quad(P(i, 0, 3).add(V(-4 * nz, 0, 4 * nx)), P(i, 0, 3).add(V(4 * nz, 0, -4 * nx)), P(i, H - 60, 3).add(V(4 * nz, 0, -4 * nx)), P(i, H - 60, 3).add(V(-4 * nz, 0, 4 * nx)), PIC.solid, c, 1.6 * dim);
        if (r(10) < 0.5) { const s = [PIC.ramen, PIC.arcade, PIC.pharmacy, PIC.cola, PIC.club][Math.floor(r(11) * 5)], y = Math.min(H - 260, 380 + r(12) * 500), e = n * 0.44; G.quad(P(n / 2 - e, y, 8), P(n / 2 + e, y, 8), P(n / 2 + e, y + e * C, 8), P(n / 2 - e, y + e * C, 8), s, [1, 1, 1], 1.5 * dim); }
      }
      if (h > 1300) bar(V(x, H - 60, z), V(x, H + 260, z), 10, [0.5, 0.06, 0.08]);
    };
    around(26, 330, 260, 1, (x, z, r) => tower(x, z, r, 340 + r(3) * 200, 520 + r(4) * 900, 0.85));
    around(30, 1100, 700, 2, (x, z, r) => tower(x, z, r, 420 + r(3) * 320, 1200 + r(4) * 1800, 0.75));
    around(34, 2500, 1200, 3, (x, z, r) => tower(x, z, r, 520 + r(3) * 420, 1800 + r(4) * 2600, 0.7));
  } else if (look.beyond === 'jungle') {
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
  } else if (look.beyond === 'moon') {
    ridge(5200, 500, 1900, [0.2, 0.2, 0.2], [0.36, 0.355, 0.35], 7); ridge(8200, 1500, 3300, [0.12, 0.12, 0.125], [0.24, 0.24, 0.245], 8);
    // The dome that holds the air: a sphere of triangles.
    const R = Math.hypot(hx, hz) * 1.08, F = (1 + Math.sqrt(5)) / 2, ico = [[-1, F, 0], [1, F, 0], [-1, -F, 0], [1, -F, 0], [0, -1, F], [0, 1, F], [0, -1, -F], [0, 1, -F], [F, 0, -1], [F, 0, 1], [-F, 0, -1], [-F, 0, 1]].map(([x, y, z]) => V(x, y, z).normalize());
    let tri = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]].map((t) => t.map((i) => ico[i]));
    for (let k = 0; k < 2; k++) tri = tri.flatMap(([a, b, c]) => { const m = (p: pc.Vec3, q: pc.Vec3) => p.clone().add(q).normalize(), x = m(a, b), y = m(b, c), z = m(c, a); return [[a, x, z], [x, b, y], [z, y, c], [x, y, z]]; });
    const done = new Set<string>(), key = (p: pc.Vec3) => `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`, put = (p: pc.Vec3) => V(cx + p.x * R, p.y * R * 0.72 - 60, cz + p.z * R);
    for (const t of tri) for (const [a, b] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) {
      const id = [key(a), key(b)].sort().join('|');
      if (done.has(id) || (a.y < 0.02 && b.y < 0.02)) continue;
      done.add(id);
      bar(put(a), put(b), 13, [0.3, 0.33, 0.38]);
    }
    // A rocket on its pad, dishes and habitats.
    const rx = x1 + 1100, rz = z0 - 500, ring = (x: number, z: number, y0: number, r0: number, y1: number, r1: number, c: RGB) => { for (let i = 0; i < 14; i++) { const p = (q: number, y: number, r: number) => V(x + Math.cos((q / 14) * 2 * Math.PI) * r, y, z + Math.sin((q / 14) * 2 * Math.PI) * r), a = ((i + 0.5) / 14) * 2 * Math.PI, l = 0.3 + 0.75 * Math.max(0, Math.cos(a) * sun.x + Math.sin(a) * sun.z); G.quad(p(i, y0, r0), p(i + 1, y0, r0), p(i + 1, y1, r1), p(i, y1, r1), PIC.solid, c, l); } };
    ring(rx, rz, 0, 150, 900, 150, [0.9, 0.9, 0.92]); ring(rx, rz, 900, 150, 960, 142, [0.95, 0.35, 0.06]); ring(rx, rz, 960, 142, 1290, 8, [0.9, 0.9, 0.92]); ring(rx, rz, 300, 152, 380, 152, [0.95, 0.35, 0.06]);
    for (let i = 0; i < 4; i++) { const a = (i / 4) * 2 * Math.PI + 0.4; bar(V(rx + Math.cos(a) * 150, 330, rz + Math.sin(a) * 150), V(rx + Math.cos(a) * 330, 0, rz + Math.sin(a) * 330), 34, [0.5, 0.5, 0.53]); }
    for (const [x, z, r] of [[x0 - 900, cz - 500, 520], [cx - 700, z0 - 1200, 640], [cx + 900, z1 + 1000, 560]]) for (let j = 0; j < 5; j++) ring(x, z, Math.sin((j / 5) * 1.57) * r, Math.cos((j / 5) * 1.57) * r, Math.sin(((j + 1) / 5) * 1.57) * r, Math.cos(((j + 1) / 5) * 1.57) * r, j === 1 ? [0.4, 0.75, 0.95] : [0.72, 0.73, 0.76]);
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
