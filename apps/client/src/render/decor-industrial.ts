import * as pc from 'playcanvas';
import type { MapDef } from '@sandline/shared/map/types.ts';
import { type CollisionWorld, createTrace } from '@sandline/shared/physics/world.ts';
import { type Vec3, vec3 } from '@sandline/shared/math/vec3.ts';
import { type Batcher, frame, hash, SEG } from './decor.ts';
import type { Glow } from './glow.ts';
import { themeOf } from './themes.ts';
import type { groundAt } from './floor.ts';

const UP = new pc.Vec3(0, 1, 0);
const V = (v: Vec3) => new pc.Vec3(v.x, v.y, v.z);

/** Unit cube or cylinder stretched from `a` to `b` along its Y axis. */
export function between(a: pc.Vec3, b: pc.Vec3, w: number, d = w): pc.Mat4 {
  const dir = b.clone().sub(a), mid = a.clone().add(b).mulScalar(0.5), up = Math.abs(dir.y) > 0.99 * dir.length() ? new pc.Vec3(1, 0, 0) : UP;
  return new pc.Mat4().setLookAt(mid, mid.clone().add(dir), up).mul(new pc.Mat4().setScale(w, d, dir.length())).mul(new pc.Mat4().setFromEulerAngles(90, 0, 0));
}

/** Render-only dressing for the steelworks: windows, downpipes, vents, panel joints, trusses, pipes and lamps. Same rules as in decor.ts. */
export function dressWorks(B: Batcher, map: MapDef, world: CollisionWorld, ground: ReturnType<typeof groundAt>, glow?: Glow): void {
  const tr = createTrace(), zero = vec3(), walls = themeOf(map).walls;
  const solid = (x: number, y: number, z: number) => world.testPosition(vec3(x, y, z), zero, zero, tr);

  for (const brush of map.brushes) {
    if (brush.invisible || !walls.has(brush.material) || brush.min.y > 0 || brush.max.y < 200) continue;
    const { min, max } = brush;
    const sides = [
      { n: new pc.Vec3(1, 0, 0), t: new pc.Vec3(0, 0, -1), len: max.z - min.z, at: (s: number) => new pc.Vec3(max.x, 0, max.z - s) },
      { n: new pc.Vec3(-1, 0, 0), t: new pc.Vec3(0, 0, 1), len: max.z - min.z, at: (s: number) => new pc.Vec3(min.x, 0, min.z + s) },
      { n: new pc.Vec3(0, 0, 1), t: new pc.Vec3(1, 0, 0), len: max.x - min.x, at: (s: number) => new pc.Vec3(min.x + s, 0, max.z) },
      { n: new pc.Vec3(0, 0, -1), t: new pc.Vec3(-1, 0, 0), len: max.x - min.x, at: (s: number) => new pc.Vec3(max.x - s, 0, min.z) },
    ];
    for (const side of sides) for (let i = 0; i < Math.floor(side.len / SEG); i++) {
      const o = side.at((i + 0.5) * SEG);
      if (!ground(o.x + side.n.x * 24, o.z + side.n.z * 24)?.level) continue;
      const open = (d: number, y: number, along = 0) => !solid(o.x + side.n.x * d + side.t.x * along, y, o.z + side.n.z * d + side.t.z * along);
      if (!open(6, 60) || !open(6, 116)) continue;
      const F = (local: [number, number, number], size: [number, number, number]) => frame(o, side.t, side.n, local, size);
      const r = (salt: number) => hash(o.x, o.z, salt), mat = brush.material;
      // Height of free wall above this spot: up to a roof or the wall's own top.
      let top = 120;
      while (top < max.y - 8 && open(6, top + 8) && open(6, top + 8, -50) && open(6, top + 8, 50)) top += 8;

      const sign = (map.signs ?? []).some((k) => Math.hypot(k.x - o.x, k.z - o.z) < 112);

      // Old paint up to the shoulder on the light brick.
      if (mat === 'whitebrick') { B.box('dado', F([0, 32, 0.6], [SEG, 64, 1.2])); B.box('steel', F([0, 65, 0.8], [SEG, 2, 1.6])); }
      // Joints of the cast panels.
      if (mat === 'cwall') { B.box('void', F([-SEG / 2, top / 2 + 5, 0.3], [1.6, top - 12, 0.6])); if (top > 170) B.box('void', F([0, 128, 0.3], [SEG, 1.4, 0.6])); }
      if (mat === 'cladding' || mat === 'frostclad') for (const y of [104, top - 6]) B.box('steel', F([0, y, 1.5], [SEG, 5, 3]));

      // Tall steel windows, many small panes, a few of them gone.
      const wh = Math.min(104, top - 168), wy = top - 24 - wh / 2;
      if ((mat === 'brick' || mat === 'whitebrick' || mat === 'frostbrick') && !sign && wh >= 48 && r(2) < 0.62) {
        const w = 92, cols = 4, rows = Math.round(wh / 24);
        B.box('void', F([0, wy, 0.3], [w, wh, 0.6]));
        // Someone is in: warm light behind the panes.
        const lit = glow && r(6) < 0.55;
        if (lit) { glow.box(F([0, wy, 0.5], [w, wh, 0.8]), [1, 0.56, 0.2], 0.95); const p = F([0, wy - wh / 2, 34], [1, 1, 1]).getTranslation(); glow.lamp(p, [1, 0.56, 0.22], 1.3); }
        for (let c = 0; c < cols; c++) for (let q = 0; q < rows; q++) if (hash(o.x + c * 31, o.z + q * 17, 21) > (lit ? 0.86 : 0.14)) B.box('glass', F([(c + 0.5) * (w / cols) - w / 2, wy - wh / 2 + (q + 0.5) * (wh / rows), 0.9], [w / cols - 1, wh / rows - 1, 0.5]));
        for (let c = 0; c <= cols; c++) B.box('steel', F([c * (w / cols) - w / 2, wy, 1.4], [c % cols ? 1.6 : 4, wh, 2.2]));
        for (let q = 0; q <= rows; q++) B.box('steel', F([0, wy - wh / 2 + q * (wh / rows), 1.4], [w, q % rows ? 1.6 : 4, 2.2]));
        B.box('cwall', F([0, wy - wh / 2 - 5, 3], [w + 14, 7, 6]));
        B.box('cwall', F([0, wy + wh / 2 + 5, 1.5], [w + 14, 9, 3]));
      } else if (!sign && top > 176 && r(3) < 0.3) {
        // Vent with slats.
        const y = Math.min(top - 26, 186);
        B.box('steel', F([0, y, 4], [44, 30, 8]));
        for (let k = 0; k < 5; k++) B.box('void', F([0, y - 10 + k * 5, 8.1], [38, 2, 0.6]));
      }
      if (sign) continue;
      if (r(4) < 0.2) {
        // Downpipe with its brackets.
        const x = -SEG / 2 + 10;
        B.cylinder('rust', F([x, top / 2, 6], [8, top, 8]));
        for (const y of [30, 110, 190]) if (y < top) B.box('steel', F([x, y, 4], [13, 3, 9]));
      } else if (r(5) < 0.22 && open(20, 90, 40)) {
        // Switch box and its conduit.
        B.box('steel', F([40, 62, 2.5], [22, 30, 5])); B.box('void', F([40, 62, 5.1], [19, 27, 0.4])); B.box('steel', F([40, 62, 5.4], [18, 26, 0.6]));
        B.box('steel', F([40, (top + 77) / 2, 1.2], [2.4, top - 77, 2.4]));
      }
    }
  }

  // Crates get a frame of boards and a brace on each side.
  for (const c of map.brushes) {
    const w = c.max.x - c.min.x, h = c.max.y - c.min.y, d = c.max.z - c.min.z, cx = (c.min.x + c.max.x) / 2, cz = (c.min.z + c.max.z) / 2;
    if (c.material !== 'crate' || c.invisible || w !== d || h < 40) continue;
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const o = new pc.Vec3(cx + (nx * w) / 2, c.min.y, cz + (nz * w) / 2), n = new pc.Vec3(nx, 0, nz), t = new pc.Vec3(nz, 0, -nx), T = 1.2;
      const F = (local: [number, number, number], size: [number, number, number]) => B.box('batten', frame(o, t, n, local, size));
      F([0, h - 3.5, T / 2], [w + T * 2, 7, T]); F([0, 3.5, T / 2], [w + T * 2, 7, T]);
      for (const s of [-1, 1]) F([(s * (w - 7)) / 2, h / 2, T / 2], [7, h - 14, T]);
      const a = o.clone().add(t.clone().mulScalar(-w / 2 + 8)).add(new pc.Vec3(nx * 0.4, 9, nz * 0.4)), b = o.clone().add(t.clone().mulScalar(w / 2 - 8)).add(new pc.Vec3(nx * 0.4, h - 9, nz * 0.4));
      const run = b.clone().sub(a), len = run.length(), up = run.clone().mulScalar(1 / len), m = new pc.Mat4(), side = new pc.Vec3().cross(up, n);
      m.data.set([side.x * 6, side.y * 6, side.z * 6, 0, up.x * len, up.y * len, up.z * len, 0, n.x * 0.8, 0, n.z * 0.8, 0, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, 1]);
      B.box('batten', m);
    }
  }

  for (const { a, b, h } of map.trusses ?? []) {
    const p = V(a), q = V(b), n = Math.max(2, Math.round(p.distance(q) / (h * 1.5))), low = new pc.Vec3(0, -h, 0);
    const at = (k: number) => new pc.Vec3().lerp(p, q, k / n);
    B.box('steel', between(p.clone().sub(new pc.Vec3(0, 4, 0)), q.clone().sub(new pc.Vec3(0, 4, 0)), 8));
    B.box('steel', between(p.clone().add(low), q.clone().add(low), 7));
    for (let k = 0; k < n; k++) {
      B.box('steel', between(at(k + (k % 2 ? 0 : 1)), at(k + (k % 2 ? 1 : 0)).add(low), 3.5));
      if (k) B.box('steel', between(at(k), at(k).add(low), 3.5));
    }
  }

  dressFittings(B, map, world, glow);

  // Warning stripes along the edges of the walkway.
  for (const b of map.brushes) {
    if (b.material !== 'steel' || b.max.y - b.min.y !== 10 || b.min.y < 100) continue;
    const alongX = b.max.x - b.min.x > b.max.z - b.min.z, y0 = b.min.y, y1 = b.max.y + 4;
    if (alongX) B.quad('hazard', new pc.Vec3(b.min.x, y0, b.max.z + 0.8), new pc.Vec3(b.max.x, y0, b.max.z + 0.8), new pc.Vec3(b.max.x, y1, b.max.z + 0.8), new pc.Vec3(b.min.x, y1, b.max.z + 0.8));
  }
}

/** Pipes and lamps of the map itself. With `glow`, lamps shine in their own colour. */
export function dressFittings(B: Batcher, map: MapDef, world: CollisionWorld, glow?: Glow): void {
  const tr = createTrace(), zero = vec3();
  for (const { points, r, material } of map.pipes ?? []) {
    for (let i = 0; i + 1 < points.length; i++) {
      const a = V(points[i]), b = V(points[i + 1]), dir = b.clone().sub(a), len = dir.length();
      dir.normalize();
      // Overlap at the bends, flanges along the way.
      B.cylinder(material, between(i ? a.clone().sub(dir.clone().mulScalar(r)) : a, i + 2 < points.length ? b.clone().add(dir.clone().mulScalar(r)) : b, r * 2), 10);
      for (let s = 60; s < len - 20; s += 150) B.cylinder('steel', between(a.clone().add(dir.clone().mulScalar(s)), a.clone().add(dir.clone().mulScalar(s + 4)), r * 2 + 5), 10);
    }
  }

  for (const { pos, kind, color, yaw = 0 } of map.lamps ?? []) {
    const shine = (m: pc.Mat4) => { if (glow) glow.box(m, color, 2.6); else B.box(name, m); };
    const p = V(pos), name = color[2] > 0.7 ? 'glowCool' : 'glowWarm', off = (x: number, y: number, z: number) => p.clone().add(new pc.Vec3(x, y, z));
    if (kind === 'pendant') {
      world.trace(vec3(p.x, p.y + 20, p.z), vec3(p.x, p.y + 400, p.z), zero, zero, tr);
      B.cylinder('cable', between(off(0, 16, 0), new pc.Vec3(p.x, tr.endPos.y, p.z), 1.4), 5);
      B.cylinder('steel', between(off(0, 10, 0), off(0, 20, 0), 9), 10);
      cone(B, 'steel', p.x, p.z, p.y + 12, 5, p.y, 19);
      B.cylinder(name, between(off(0, 1, 0), off(0, 3, 0), 20), 10);
    } else if (kind === 'tube') {
      const r = (yaw * Math.PI) / 180, t = new pc.Vec3(Math.cos(r) * 26, 0, -Math.sin(r) * 26);
      B.box('steel', between(p.clone().sub(t), p.clone().add(t), 8, 3));
      shine(between(p.clone().sub(t.clone().mulScalar(0.94)).sub(new pc.Vec3(0, 2.4, 0)), p.clone().add(t.clone().mulScalar(0.94)).sub(new pc.Vec3(0, 2.4, 0)), 4, 2));
    } else {
      const r = (yaw * Math.PI) / 180, n = new pc.Vec3(Math.sin(r), 0, Math.cos(r)), t = new pc.Vec3(Math.cos(r), 0, -Math.sin(r));
      B.box('steel', frame(p, t, n, [0, 6, 4], [16, 12, 10])); shine(frame(p, t, n, [0, -1, 5], [12, 3, 7]));
    }
  }
}

/** Lamp shade, seen from both sides. */
function cone(B: Batcher, mat: string, x: number, z: number, y0: number, r0: number, y1: number, r1: number): void {
  const N = 12, P = (i: number, y: number, r: number) => new pc.Vec3(x + Math.cos((i / N) * Math.PI * 2) * r, y, z + Math.sin((i / N) * Math.PI * 2) * r);
  for (let i = 0; i < N; i++) {
    B.quad(mat, P(i + 1, y1, r1), P(i, y1, r1), P(i, y0, r0), P(i + 1, y0, r0));
    B.quad(mat, P(i, y1, r1 - 0.5), P(i + 1, y1, r1 - 0.5), P(i + 1, y0, r0 - 0.5), P(i, y0, r0 - 0.5));
  }
}
