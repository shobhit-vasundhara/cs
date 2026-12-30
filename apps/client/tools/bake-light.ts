/**
 * Works out the light on the map and writes public/assets/light/<map>.lm, and <map>.lp for people and things that move. Run `npm run bake` after changing the map,
 * its dressing or the sun; the game warns in the console when the file is out of date.
 *
 * Each texel gets: how much of the sun's disc it sees, the light from the open part of the sky, and one bounce of
 * sunlight off the surfaces around it, plus large soft stains so that repeated textures do not look tiled.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { getMap, MAPS, mapId } from '@sandline/shared/map/index.ts';
import { NavGrid } from '@sandline/shared/game/nav.ts';
import { CollisionWorld, createTrace } from '@sandline/shared/physics/world.ts';
import { type Vec3, vec3 } from '@sandline/shared/math/vec3.ts';
import { type Chart, filter, LIGHT_SCALE, Lightmap, toByte } from '../src/render/lightmap.ts';
import { GRID_BYTES, GRID_RISE, GRID_STEP, type GridSize, packGrid } from '../src/render/light-grid.ts';
import { buildMapEntity } from '../src/render/map-mesh.ts';
import { buildDecor } from '../src/render/decor.ts';
import { themeOf } from '../src/render/themes.ts';
import { ambientSky, parseHdr } from '../src/render/sky.ts';
import { paintSky } from '../src/render/sky-art.ts';

const ASSETS = fileURLToPath(new URL('../public/assets/', import.meta.url));
const RAYS = 96, SUN_RAYS = 24, REACH = 1600;
/** Share of the sky's light that counts, a little cooler than the sun: shade has to read as shade. */
const SKY = [0.62, 0.66, 0.74], BOUNCE = 0.6;
/** How far the light of signs and flames goes. */
const GLOW_REACH = 480;
/** Brightness of each kind of lamp. */
const LAMP = { pendant: 8, tube: 2.6, wall: 3, down: 5.6, spot: 5.2, cove: 1.4 };

/** Rays from each point of the grid. */
const GRID_RAYS = 384;
/** `--grid` leaves the light on the map alone and only makes the grid. */
const gridOnly = process.argv.includes('--grid');

/** A thread is told its map; run by hand, the script takes map names and does all of them without any. */
const names = isMainThread ? process.argv.slice(2).filter((a) => !a.startsWith('--')) : [(workerData as { id: string }).id];
const maps = (names.length ? names.map(mapId) : MAPS.map((m) => m.id)).map((id) => {
  const map = getMap(id), light = new Lightmap(map.sunDir), none = null as never;
  buildMapEntity(none, map, () => 128, light);
  buildDecor(none, map, () => 128, light);
  light.pack();
  // Furniture has plain shapes for collision; its light goes by the shapes one sees.
  return { id, map, light, world: new CollisionWorld(themeOf(map).indoor ? map.brushes.filter((b) => !b.invisible) : map.brushes) };
});

/** The part of the map where people can be, and which of its points are near enough to matter. */
function gridOf(map: (typeof maps)[number]['map']): { size: GridSize; want: Uint32Array } {
  const spots = new NavGrid(new CollisionWorld(map.brushes), map.spawns.map((s) => s.pos)).spots;
  const lo = (k: 'x' | 'y' | 'z') => spots.reduce((m, p) => Math.min(m, p[k]), Infinity), hi = (k: 'x' | 'y' | 'z') => spots.reduce((m, p) => Math.max(m, p[k]), -Infinity);
  const x = lo('x') - GRID_STEP, y = lo('y') + 8, z = lo('z') - GRID_STEP;
  const size = { x, y, z, nx: Math.ceil((hi('x') - x) / GRID_STEP) + 2, ny: Math.ceil((hi('y') + 80 - y) / GRID_RISE) + 1, nz: Math.ceil((hi('z') - z) / GRID_STEP) + 2 };
  const near = new Set<number>();
  for (const p of spots) {
    const i = Math.floor((p.x - x) / GRID_STEP), k = Math.floor((p.z - z) / GRID_STEP), j0 = Math.floor((p.y - y) / GRID_RISE), j1 = Math.ceil((p.y + 80 - y) / GRID_RISE);
    for (let j = Math.max(0, j0); j <= Math.min(size.ny - 1, j1); j++) for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) near.add((j * size.nz + k + b) * size.nx + i + a);
  }
  return { size, want: Uint32Array.from(near) };
}

async function grid({ id, map, light }: (typeof maps)[number]): Promise<void> {
  const t0 = performance.now(), { size, want } = gridOf(map), n = size.nx * size.ny * size.nz, shared = new SharedArrayBuffer(n * GRID_BYTES), next = new SharedArrayBuffer(4);
  await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 2) }, () => new Promise<void>((ok, fail) => {
    new Worker(new URL(import.meta.url), { workerData: { id, shared, next, size, want } }).on('error', fail).on('exit', () => ok());
  })));
  const packed = gzipSync(packGrid(light.key(), size, new Uint8Array(shared).slice()), { level: 9 });
  mkdirSync(`${ASSETS}light`, { recursive: true });
  writeFileSync(`${ASSETS}light/${map.name}.lp`, packed);
  console.log(`${id}: ${want.length} of ${n} points, ${(packed.length / 1024).toFixed(0)} KB in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}

async function main({ id, map, light }: (typeof maps)[number]): Promise<void> {
  const t0 = performance.now(), size = light.width * light.height, n = Math.max(1, availableParallelism() - 2);
  const shared = new SharedArrayBuffer(size * 4), next = new SharedArrayBuffer(4);
  console.log(`${id}: ${light.charts.length} faces, ${light.width} x ${light.height} texels, ${n} threads`);
  await Promise.all(Array.from({ length: n }, () => new Promise<void>((ok, fail) => {
    new Worker(new URL(import.meta.url), { workerData: { id, shared, next } }).on('error', fail).on('exit', () => ok());
  })));
  const px = new Uint8Array(size * 4);
  px.set(new Uint8Array(shared));
  const file = new Uint8Array(12 + size * 4), head = new DataView(file.buffer);
  head.setUint32(0, light.key(), true); head.setUint32(4, light.width, true); head.setUint32(8, light.height, true);
  file.set(filter(px, light.width, size), 12);
  const packed = gzipSync(file, { level: 9 });
  mkdirSync(`${ASSETS}light`, { recursive: true });
  writeFileSync(`${ASSETS}light/${map.name}.lm`, packed);
  console.log(`${(packed.length / 1048576).toFixed(1)} MB in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}

function work(): void {
  const { shared, next, size, want } = workerData as { shared: SharedArrayBuffer; next: SharedArrayBuffer; size?: GridSize; want?: Uint32Array };
  const { map, light, world } = maps[0], look = themeOf(map), SUN = look.sunColor.map((c) => Math.pow(c, 2.2) * look.sunPower), ALBEDO = look.albedo, WALL = look.wallAlbedo, FLOOR = look.floorLight, glowReach = look.indoor ? 150 : GLOW_REACH;
  const px = new Uint8Array(shared), at = new Int32Array(next);
  const tris = new Tris(light.occluders), hdr = look.skyArt ? { width: 256, height: 128, data: paintSky(look.skyArt, 256, 128) } : parseHdr(new Uint8Array(readFileSync(`${ASSETS}sky/sky.hdr`)));
  const sky = ambientSky(hdr.data, hdr.width, hdr.height, look.ambient), sun = unit(map.sunDir), zero = vec3(), tr = createTrace(), end = vec3(), out = [0, 0, 0];
  const basis = (n: Vec3) => { const t = unit(Math.abs(n.y) > 0.9 ? cross(n, vec3(1, 0, 0)) : cross(n, vec3(0, 1, 0))); return [t, cross(n, t)]; };
  const [sx, sy] = basis(sun);

  const skyAt = (d: Vec3) => {
    const u = Math.atan2(d.x, d.z) / (2 * Math.PI) + 0.5, v = 0.5 - Math.asin(Math.max(-1, Math.min(1, d.y))) / Math.PI;
    const i = (Math.min(hdr.height - 1, Math.floor(v * hdr.height)) * hdr.width + Math.min(hdr.width - 1, Math.floor(u * hdr.width))) * 4, f = 2 ** (sky[i + 3] - 136);
    out[0] = sky[i] * f; out[1] = sky[i + 1] * f; out[2] = sky[i + 2] * f;
  };
  /** Distance to the first surface as a share of REACH, 1 for open sky. `tr` keeps the brush. Near walls are tried first: long rays are slow. */
  const cast = (p: Vec3, d: Vec3): number => {
    let best = 1, from = 0;
    for (const to of [0.1, 0.35, 1]) {
      const a = vec3(p.x + d.x * REACH * from, p.y + d.y * REACH * from, p.z + d.z * REACH * from);
      end.x = p.x + d.x * REACH * to; end.y = p.y + d.y * REACH * to; end.z = p.z + d.z * REACH * to;
      if (world.trace(a, end, zero, zero, tr).fraction < 1) { best = from + (to - from) * tr.fraction; break; }
      if (d.y > 0 && end.y > 700) break;
      from = to;
    }
    return best;
  };
  const sunny = (p: Vec3, d: Vec3) => cast(p, d) === 1 && !tris.hit(p, d, REACH);

  /** What arrives at `p` from the direction `d`, into `out`. */
  const light1 = (p: Vec3, d: Vec3) => {
    const f = cast(p, d);
    if (f === 1) {
      if (tris.hit(p, d, 400)) { out[0] = 0.25; out[1] = 0.2; out[2] = 0.14; return; }
      skyAt(d);
      for (let k = 0; k < 3; k++) out[k] *= SKY[k] * look.sky;
      return;
    }
    // Furniture in the way: dark, as little light gets between it and here.
    if (look.indoor && tris.hit(p, d, Math.min(200, f * REACH))) { out[0] = 0.14; out[1] = 0.12; out[2] = 0.1; return; }
    const col = ALBEDO[world.brushes[tr.brush]?.material] ?? WALL, m = vec3(tr.normal.x, tr.normal.y, tr.normal.z), nl = dot(m, sun);
    const at2 = vec3(p.x + d.x * REACH * f + m.x, p.y + d.y * REACH * f + m.y, p.z + d.z * REACH * f + m.z);
    const direct = nl > 0 && sunny(at2, sun) ? nl : 0;
    // What that surface gets from the sky and from further bounces, as a guess: less the closer it is.
    const rest = look.indoor ? (m.y > 0.5 ? 1.1 : 0.55) * Math.min(1, 0.22 + (f * REACH) / 160) : 0.1 + 0.3 * Math.min(1, (f * REACH) / 220);
    for (let k = 0; k < 3; k++) out[k] = col[k] * BOUNCE * (SUN[k] * direct + rest);
  };
  /** Light of one lamp where nothing is in between, as if it fell straight on. */
  const lampAt = (l: { kind: keyof typeof LAMP }, dist: number, dy: number) => LAMP[l.kind] * (l.kind === 'cove' ? 1 : 0.2 + 0.8 * Math.max(0, dy / dist)) * (1 - dist / 760) / (1 + (dist / 90) ** 2);
  const signAt = (dist: number) => (2.2 * (look.glow ?? 1) * (1 - dist / glowReach)) / (1 + (dist / 80) ** 2);

  /** One point of the grid: the light all round, and from which side it comes. */
  const probe = (i: number) => {
    const g = size!, p = vec3(g.x + (i % g.nx) * GRID_STEP, g.y + Math.floor(i / (g.nx * g.nz)) * GRID_RISE, g.z + (Math.floor(i / g.nx) % g.nz) * GRID_STEP);
    if (world.testPosition(p, zero, zero, tr)) return;
    const all = [0, 0, 0], way = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const add = (d: Vec3, r: number, gr: number, b: number) => { const c = [r, gr, b]; for (let k = 0; k < 3; k++) { all[k] += c[k]; way[k] += c[k] * d.x; way[3 + k] += c[k] * d.y; way[6 + k] += c[k] * d.z; } };
    for (let q = 0; q < GRID_RAYS; q++) {
      const y = 1 - (2 * q + 1) / GRID_RAYS, s = Math.sqrt(1 - y * y), a = q * 2.399963, d = vec3(Math.cos(a) * s, y, Math.sin(a) * s);
      light1(p, d);
      add(d, out[0] / GRID_RAYS, out[1] / GRID_RAYS, out[2] / GRID_RAYS);
    }
    const from = (at: Vec3, color: readonly number[], reach: number, k: (dist: number, dy: number) => number) => {
      const dx = at.x - p.x, dy = at.y - p.y, dz = at.z - p.z, dist = Math.hypot(dx, dy, dz) || 1;
      if (dist > reach || world.trace(p, at, zero, zero, tr).fraction < 1) return;
      const d = vec3(dx / dist, dy / dist, dz / dist);
      if (look.indoor && tris.hit(p, d, dist - 12)) return;
      const f = k(dist, dy) / 4;
      add(d, color[0] * f, color[1] * f, color[2] * f);
    };
    for (const l of map.lamps ?? []) from(l.pos, l.color, 760, (dist, dy) => lampAt(l, dist, dy));
    for (const l of light.lamps) from(l.pos, l.color, glowReach, signAt);
    const o = i * GRID_BYTES;
    for (let k = 0; k < 3; k++) {
      px[o + k] = Math.max(1, Math.min(255, Math.round(Math.sqrt((all[k] + FLOOR[k]) / 2) * 255)));
      const whole = 2 * (px[o + k] / 255) ** 2;
      for (let a = 0; a < 3; a++) px[o + 3 + a * 3 + k] = Math.max(1, Math.min(255, Math.round(128 + (127 * way[a * 3 + k]) / whole)));
    }
  };
  if (size) {
    for (let i = Atomics.add(at, 0, 1); i < want!.length; i = Atomics.add(at, 0, 1)) probe(want![i]);
    parentPort!.close();
    return;
  }

  const bake = (c: Chart, seed: number) => {
    const { w, h } = c, face = look.indoor ? 0 : dot(c.n, sun), val = new Float32Array(w * h * 4), ok = new Uint8Array(w * h);
    const cx = c.o.x + (c.u.x * (w - 1) + c.v.x * (h - 1)) / 2, cy = c.o.y + (c.u.y * (w - 1) + c.v.y * (h - 1)) / 2, cz = c.o.z + (c.u.z * (w - 1) + c.v.z * (h - 1)) / 2;
    // Only lamps that can reach some part of this face.
    const pts = c.corners?.p ?? [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].map(([i, j]) => vec3(c.o.x + c.u.x * i + c.v.x * j, c.o.y + c.u.y * i + c.v.y * j, c.o.z + c.u.z * i + c.v.z * j));
    const lo = pts.reduce((a, q) => vec3(Math.min(a.x, q.x), Math.min(a.y, q.y), Math.min(a.z, q.z))), hi = pts.reduce((a, q) => vec3(Math.max(a.x, q.x), Math.max(a.y, q.y), Math.max(a.z, q.z)));
    const near = <T extends { pos: Vec3 }>(all: readonly T[], reach: number) => all.filter(({ pos: q }) => Math.hypot(Math.max(0, lo.x - q.x, q.x - hi.x), Math.max(0, lo.y - q.y, q.y - hi.y), Math.max(0, lo.z - q.z, q.z - hi.z)) <= reach);
    const lamps = near(map.lamps ?? [], 760), signs = near(light.lamps, glowReach);
    let n = c.n, [tx, ty] = basis(n);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let x = c.o.x + c.u.x * i + c.v.x * j, y = c.o.y + c.u.y * i + c.v.y * j, z = c.o.z + c.u.z * i + c.v.z * j;
      if (c.corners) { const q = j ? 3 - i : i, at = c.corners.p[q]; x = at.x; y = at.y; z = at.z; n = c.corners.n[q]; [tx, ty] = basis(n); }
      // Edge texels sit on the corner itself: step a little inwards, out of the wall next to it.
      const k = Math.min(1, 1 / (Math.hypot(cx - x, cy - y, cz - z) || 1));
      x += (cx - x) * k + n.x * 0.7; y += (cy - y) * k + n.y * 0.7; z += (cz - z) * k + n.z * 0.7;
      const p = vec3(x, y, z), o = (j * w + i) * 4;
      if (world.testPosition(p, zero, zero, tr) || tris.inside(p, n)) continue;
      ok[j * w + i] = 1;
      let seen = 0;
      if (face > 0.01) {
        for (let q = 0; q < SUN_RAYS; q++) {
          // A point within the texel, and one on a sun drawn a little larger than life for a soft edge.
          const [r1, r2] = halton(q + seed), a = r1 * 2 * Math.PI, r = Math.sqrt(r2) * 0.012, ju = ((q % 5) / 4 - 0.5) * 0.9, jv = (Math.floor(q / 5) / 4 - 0.5) * 0.9;
          const d = vec3(sun.x + (sx.x * Math.cos(a) + sy.x * Math.sin(a)) * r, sun.y + (sx.y * Math.cos(a) + sy.y * Math.sin(a)) * r, sun.z + (sx.z * Math.cos(a) + sy.z * Math.sin(a)) * r);
          const e = vec3(p.x + c.u.x * ju + c.v.x * jv, p.y + c.u.y * ju + c.v.y * jv, p.z + c.u.z * ju + c.v.z * jv);
          if (sunny(world.testPosition(e, zero, zero, tr) ? p : e, d)) seen++;
        }
        seen /= SUN_RAYS;
      }
      let r = 0, g = 0, b = 0;
      const turn = (c.corners ? rand(x * 0.37, z * 0.41 + y) : rand(i * 7.13 + seed, j * 3.71)) * 2 * Math.PI, rays = c.small ? RAYS / 2 : RAYS;
      for (let q = 0; q < rays; q++) {
        const u = (q + 0.5) / rays, a = q * 2.399963 + turn, s = Math.sqrt(u), t = Math.sqrt(1 - u), ca = Math.cos(a) * s, sa = Math.sin(a) * s;
        const d = vec3(tx.x * ca + ty.x * sa + n.x * t, tx.y * ca + ty.y * sa + n.y * t, tx.z * ca + ty.z * sa + n.z * t);
        light1(p, d);
        r += out[0]; g += out[1]; b += out[2];
      }
      // Lamps, each as four points for a soft shadow.
      for (const l of lamps) {
        const dx = l.pos.x - p.x, dy = l.pos.y - p.y, dz = l.pos.z - p.z, dist = Math.hypot(dx, dy, dz);
        const cos = (dx * n.x + dy * n.y + dz * n.z) / dist;
        if (dist > 760 || cos <= 0) continue;
        let clear = 0;
        for (let q = 0; q < 4; q++) {
          const to = vec3(l.pos.x + (q & 1 ? 7 : -7), l.pos.y, l.pos.z + (q & 2 ? 7 : -7));
          if (world.trace(p, to, zero, zero, tr).fraction < 1) continue;
          if (look.indoor) { const e = Math.hypot(to.x - p.x, to.y - p.y, to.z - p.z); if (tris.hit(p, vec3((to.x - p.x) / e, (to.y - p.y) / e, (to.z - p.z) / e), e)) continue; }
          clear++;
        }
        // Shades throw most of it downwards.
        const f = rays * (clear / 4) * cos * lampAt(l, dist, dy);
        r += l.color[0] * f; g += l.color[1] * f; b += l.color[2] * f;
      }
      // Signs and flames shine every way but not far.
      for (const l of signs) {
        const dx = l.pos.x - p.x, dy = l.pos.y - p.y, dz = l.pos.z - p.z, dd = dx * dx + dy * dy + dz * dz;
        if (dd > glowReach ** 2) continue;
        const dist = Math.sqrt(dd), cos = (dx * n.x + dy * n.y + dz * n.z) / dist;
        if (cos <= 0 || world.trace(p, l.pos, zero, zero, tr).fraction < 1) continue;
        const f = rays * cos * signAt(dist);
        r += l.color[0] * f; g += l.color[1] * f; b += l.color[2] * f;
      }
      const s = c.small ? 1 : look.indoor ? 0.94 + 0.06 * stain(p, n) : stain(p, n);
      val[o] = (r / rays + FLOOR[0]) * s; val[o + 1] = (g / rays + FLOOR[1]) * s; val[o + 2] = (b / rays + FLOOR[2]) * s; val[o + 3] = seen * Math.min(1, s * 0.96);
    }
    fill(val, ok, w, h);
    smooth(val, w, h);
    light.each(c, (i, j, o) => {
      const v = (j * w + i) * 4, dither = rand(o, 1.7);
      for (let k = 0; k < 3; k++) px[o + k] = toByte(val[v + k] / LIGHT_SCALE, dither);
      px[o + 3] = Math.max(0, Math.min(255, Math.floor(val[v + 3] * 255 + dither)));
    });
  };
  // Biggest faces first, so that no thread is left alone with one at the end.
  const order = light.charts.map((c, i) => [c, i] as const).sort((p, q) => q[0].w * q[0].h - p[0].w * p[0].h);
  for (let i = Atomics.add(at, 0, 1); i < order.length; i = Atomics.add(at, 0, 1)) bake(order[i][0], order[i][1] % 97);
  parentPort!.close();
}

/** Dirt and wear in large soft patches: 0.75 to 1.08. */
function stain(p: Vec3, n: Vec3): number {
  if (n.y > 0.5) return 0.8 + 0.3 * noise(p.x / 310, p.z / 310, 3) * 0.7 + 0.16 * noise(p.x / 70, p.z / 70, 9);
  const a = Math.abs(n.x) > 0.5 ? p.z : p.x, streak = noise(a / 26, p.y / 420, 5);
  // Water runs down from the top, sand splashes up from below.
  return 0.8 + 0.2 * noise(a / 230, p.y / 200, 1) + 0.13 * streak;
}

/** Buried texels take the colour of the nearest good ones, so that no dark line creeps out from under things. */
function fill(v: Float32Array, ok: Uint8Array, w: number, h: number): void {
  for (let round = 0; round < w + h && ok.includes(0); round++) {
    const was = ok.slice();
    let any = false;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      if (was[j * w + i]) continue;
      let n = 0;
      const sum = [0, 0, 0, 0];
      for (const [a, b] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) if (a >= 0 && b >= 0 && a < w && b < h && was[b * w + a]) { n++; for (let k = 0; k < 4; k++) sum[k] += v[(b * w + a) * 4 + k]; }
      if (n) { any = true; ok[j * w + i] = 1; for (let k = 0; k < 4; k++) v[(j * w + i) * 4 + k] = sum[k] / n; }
    }
    if (!any) return;
  }
}

/** Take the grain out of the indirect light. Border texels stay as they are, or faces side by side would stop matching. */
function smooth(v: Float32Array, w: number, h: number): void {
  for (let pass = 0; pass < 2; pass++) {
    const s = v.slice();
    for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) for (let k = 0; k < 3; k++) {
      const o = (j * w + i) * 4 + k;
      v[o] = (s[o] * 4 + (s[o - 4] + s[o + 4] + s[o - w * 4] + s[o + w * 4]) * 2 + s[o - w * 4 - 4] + s[o - w * 4 + 4] + s[o + w * 4 - 4] + s[o + w * 4 + 4]) / 16;
    }
  }
}

/** The dressing's triangles in a tree of boxes. */
class Tris {
  private readonly t: number[];
  private readonly root: Node | null;
  constructor(t: number[]) {
    this.t = t;
    const ids = Array.from({ length: t.length / 9 }, (_, i) => i);
    this.root = ids.length ? this.build(ids) : null;
  }
  private build(ids: number[]): Node {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const i of ids) for (let k = 0; k < 9; k++) { const v = this.t[i * 9 + k]; lo[k % 3] = Math.min(lo[k % 3], v); hi[k % 3] = Math.max(hi[k % 3], v); }
    if (ids.length <= 6) return { lo, hi, ids };
    const ext = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], ax = ext.indexOf(Math.max(...ext));
    ids.sort((p, q) => this.t[p * 9 + ax] - this.t[q * 9 + ax]);
    const m = ids.length >> 1;
    return { lo, hi, a: this.build(ids.slice(0, m)), b: this.build(ids.slice(m)) };
  }
  hit(p: Vec3, d: Vec3, reach: number): boolean { return this.near(p, d, reach) !== 0; }
  /** Within a box of the dressing: the way out meets the back of a face. */
  inside(p: Vec3, n: Vec3): boolean { return this.near(p, n, 7) === -1; }
  /** 0 nothing, 1 the front of the nearest triangle, -1 its back. */
  private near(p: Vec3, d: Vec3, reach: number): number {
    const o = [p.x, p.y, p.z], v = [d.x, d.y, d.z], stack = this.root ? [this.root] : [], T = this.t;
    let best = reach, side = 0;
    while (stack.length) {
      const q = stack.pop()!;
      let a = 0, b = best;
      for (let k = 0; k < 3; k++) {
        const inv = 1 / (v[k] || 1e-9), t1 = (q.lo[k] - 0.01 - o[k]) * inv, t2 = (q.hi[k] + 0.01 - o[k]) * inv;
        a = Math.max(a, Math.min(t1, t2)); b = Math.min(b, Math.max(t1, t2));
      }
      if (a > b) continue;
      if (!q.ids) { stack.push(q.a!, q.b!); continue; }
      for (const id of q.ids) {
        const i = id * 9, e1 = [T[i + 3] - T[i], T[i + 4] - T[i + 1], T[i + 5] - T[i + 2]], e2 = [T[i + 6] - T[i], T[i + 7] - T[i + 1], T[i + 8] - T[i + 2]];
        const px = v[1] * e2[2] - v[2] * e2[1], py = v[2] * e2[0] - v[0] * e2[2], pz = v[0] * e2[1] - v[1] * e2[0], det = e1[0] * px + e1[1] * py + e1[2] * pz;
        if (Math.abs(det) < 1e-9) continue;
        const s = [o[0] - T[i], o[1] - T[i + 1], o[2] - T[i + 2]], u = (s[0] * px + s[1] * py + s[2] * pz) / det;
        if (u < 0 || u > 1) continue;
        const qx = s[1] * e1[2] - s[2] * e1[1], qy = s[2] * e1[0] - s[0] * e1[2], qz = s[0] * e1[1] - s[1] * e1[0], w = (v[0] * qx + v[1] * qy + v[2] * qz) / det;
        if (w < 0 || u + w > 1) continue;
        const t = (e2[0] * qx + e2[1] * qy + e2[2] * qz) / det;
        if (t > 0.01 && t < best) { best = t; side = det > 0 ? 1 : -1; }
      }
    }
    return side;
  }
}
interface Node { lo: number[]; hi: number[]; ids?: number[]; a?: Node; b?: Node }

function rand(x: number, y: number): number { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
/** Value noise with three octaves, 0 to 1. */
function noise(x: number, y: number, seed: number): number {
  let sum = 0, amp = 0.55;
  for (let k = 0; k < 3; k++, x *= 2.03, y *= 2.03, amp *= 0.55) {
    const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), r = (a: number, b: number) => rand(a + seed * 17 + k * 5, b);
    sum += amp * ((r(i, j) * (1 - u) + r(i + 1, j) * u) * (1 - v) + (r(i, j + 1) * (1 - u) + r(i + 1, j + 1) * u) * v);
  }
  return sum;
}
function halton(i: number): [number, number] {
  const h = (b: number) => { let f = 1, r = 0; for (let k = i + 1; k > 0; k = Math.floor(k / b)) { f /= b; r += f * (k % b); } return r; };
  return [h(2), h(3)];
}
function dot(a: Vec3, b: Vec3): number { return a.x * b.x + a.y * b.y + a.z * b.z; }
function cross(a: Vec3, b: Vec3): Vec3 { return vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
function unit(v: Vec3): Vec3 { const l = Math.hypot(v.x, v.y, v.z) || 1; return vec3(v.x / l, v.y / l, v.z / l); }

if (isMainThread) for (const m of maps) { if (!gridOnly) await main(m); await grid(m); } else work();
