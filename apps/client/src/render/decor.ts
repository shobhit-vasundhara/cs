import * as pc from 'playcanvas';
import type { MapDef } from '@sandline/shared/map/types.ts';
import { groundAt } from './floor.ts';
import { dressFittings, dressWorks } from './decor-industrial.ts';
import { dressPolar, dressTemple } from './decor-worlds.ts';
import { dressOffice, officeMaterials } from './decor-office.ts';
import { buildBackdrop } from './backdrop.ts';
import { Glow } from './glow.ts';
import { themeOf } from './themes.ts';
import { chunkOf, squareOf } from './map-mesh.ts';
import { CollisionWorld, createTrace } from '@sandline/shared/physics/world.ts';
import { type Lightmap, MASK_BAKED, pinUnlit, setSunlit } from './lightmap.ts';
import { vec3 } from '@sandline/shared/math/vec3.ts';

/**
 * Render-only architectural dressing for a desert town, generated from the
 * map's exposed wall faces: windows with sills and wooden shutters, roof
 * beams, painted doors, cloth awnings, hanging cables and sand drifts.
 *
 * Everything is either out of reach (>= 140 units up) or flush with the
 * wall (<= 3 units proud) or ankle-high (sand), so it never disagrees with
 * collision in a way a player can feel. All pieces are merged into one mesh
 * per material and chunk of the map: a handful of draw calls.
 */

export const SEG = 128;

interface Group { pos: number[]; nrm: number[]; uv: number[]; uv1: number[]; idx: number[] }

export class Batcher {
  readonly groups = new Map<string, Group>();
  private readonly texScale: (mat: string) => number;
  private readonly light: Lightmap;
  private readonly side: number;
  constructor(texScale: (mat: string) => number, light: Lightmap, side: number) {
    this.side = side;
    this.light = light;
    this.texScale = texScale;
  }

  private g(key: string): Group {
    let g = this.groups.get(key);
    if (!g) this.groups.set(key, (g = { pos: [], nrm: [], uv: [], uv1: [], idx: [] }));
    return g;
  }

  /** Planar quad (CCW from outside), world-planar UVs on its dominant axis. */
  quad(mat: string, a: pc.Vec3, b: pc.Vec3, c: pc.Vec3, d: pc.Vec3): void {
    const g = this.g(`${mat}|${squareOf(this.side, (a.x + c.x) / 2, (a.z + c.z) / 2)}`);
    const n = new pc.Vec3().cross(b.clone().sub(a), c.clone().sub(a)).normalize();
    const ts = this.texScale(mat);
    const base = g.pos.length / 3;
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    for (const v of [a, b, c, d]) {
      g.pos.push(v.x, v.y, v.z);
      g.nrm.push(n.x, n.y, n.z);
      if (ay >= ax && ay >= az) g.uv.push(v.x / ts, v.z / ts);
      else if (ax >= az) g.uv.push(v.z / ts, v.y / ts);
      else g.uv.push(v.x / ts, v.y / ts);
    }
    const verts = [a, b, c, d].map((v) => vec3(v.x, v.y, v.z));
    this.light.add(verts, this.light.chart(verts, vec3(n.x, n.y, n.z), true), g.uv1);
    if (!THIN.has(mat) && !GLOW.has(mat)) for (const t of [[a, b, c], [a, c, d]]) for (const v of t) this.light.occluders.push(v.x, v.y, v.z);
    g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Piece of a curved surface with its own direction at each corner; `uv` overrides the flat mapping. */
  patch(mat: string, p: pc.Vec3[], n: pc.Vec3[], uv?: readonly (readonly [number, number])[]): void {
    const [a, b, c, d] = p, g = this.g(`${mat}|${squareOf(this.side, (a.x + c.x) / 2, (a.z + c.z) / 2)}`), base = g.pos.length / 3, ts = this.texScale(mat);
    const f = new pc.Vec3().cross(c.clone().sub(a), d.clone().sub(b)), ax = Math.abs(f.x), ay = Math.abs(f.y), az = Math.abs(f.z);
    p.forEach((v, i) => {
      g.pos.push(v.x, v.y, v.z); g.nrm.push(n[i].x, n[i].y, n[i].z);
      if (uv) g.uv.push(uv[i][0], uv[i][1]); else if (ay >= ax && ay >= az) g.uv.push(v.x / ts, v.z / ts); else if (ax >= az) g.uv.push(v.z / ts, v.y / ts); else g.uv.push(v.x / ts, v.y / ts);
    });
    const V = (q: pc.Vec3) => vec3(q.x, q.y, q.z);
    this.light.patch(p.map(V), n.map(V), g.uv1);
    if (!THIN.has(mat) && !GLOW.has(mat)) for (const t of [[a, b, c], [a, c, d]]) for (const v of t) this.light.occluders.push(v.x, v.y, v.z);
    g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Curved surface as rows of points that its faces share, which takes a fraction of the memory of `patch`. Without `uv` the picture follows the surface. */
  grid(mat: string, p: pc.Vec3[][], n: pc.Vec3[][], uv?: (readonly [number, number])[][]): void {
    const h = p.length, w = p[0].length, mid = p[h >> 1][w >> 1], g = this.g(`${mat}|${squareOf(this.side, mid.x, mid.z)}`), base = g.pos.length / 3, ts = this.texScale(mat);
    const along = (at: (i: number) => pc.Vec3, k: number) => { const out = [0]; for (let i = 1; i < k; i++) out.push(out[i - 1] + at(i).distance(at(i - 1)) / ts); return out; };
    const S = along((i) => p[h >> 1][i], w), T = along((j) => p[j][w >> 1], h), V = (q: pc.Vec3) => vec3(q.x, q.y, q.z);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const v = p[j][i], m = n[j][i];
      g.pos.push(v.x, v.y, v.z); g.nrm.push(m.x, m.y, m.z);
      if (uv) g.uv.push(uv[j][i][0], uv[j][i][1]); else g.uv.push(S[i], T[j]);
    }
    this.light.grid(p.flat().map(V), n.flat().map(V), w, g.uv1);
    const solid = !THIN.has(mat) && !GLOW.has(mat), e = new pc.Vec3(), f = new pc.Vec3(), c = new pc.Vec3();
    for (let j = 0; j + 1 < h; j++) for (let i = 0; i + 1 < w; i++) {
      const at = [[j, i], [j, i + 1], [j + 1, i + 1], [j + 1, i]], q = at.map(([r, k]) => p[r][k]);
      c.cross(e.sub2(q[2], q[0]), f.sub2(q[3], q[1]));
      if (c.lengthSq() < 1e-6) continue;
      // Corners run against the clock when seen from the side the surface looks at.
      if (at.reduce((s, [r, k]) => s + c.dot(n[r][k]), 0) < 0) { at.reverse(); q.reverse(); }
      const I = at.map(([r, k]) => base + r * w + k);
      g.idx.push(I[0], I[1], I[2], I[0], I[2], I[3]);
      if (solid) for (const t of [0, 1, 2, 0, 2, 3]) this.light.occluders.push(q[t].x, q[t].y, q[t].z);
    }
  }

  /** Box from a transform applied to the unit cube [-0.5, 0.5]^3. */
  box(mat: string, m: pc.Mat4): void {
    const P = (x: number, y: number, z: number) => m.transformPoint(new pc.Vec3(x, y, z));
    const c = [P(-.5, -.5, -.5), P(.5, -.5, -.5), P(.5, .5, -.5), P(-.5, .5, -.5), P(-.5, -.5, .5), P(.5, -.5, .5), P(.5, .5, .5), P(-.5, .5, .5)];
    this.quad(mat, c[4], c[5], c[6], c[7]); // +z
    this.quad(mat, c[1], c[0], c[3], c[2]); // -z
    this.quad(mat, c[5], c[1], c[2], c[6]); // +x
    this.quad(mat, c[0], c[4], c[7], c[3]); // -x
    this.quad(mat, c[7], c[6], c[2], c[3]); // +y
    this.quad(mat, c[0], c[1], c[5], c[4]); // -y
  }

  /** Cylinder (8 sides, capped) along the transform's local Y, unit radius 0.5, height 1. */
  cylinder(mat: string, m: pc.Mat4, sides = 8): void {
    const ring = (y: number) => Array.from({ length: sides }, (_, i) => {
      const a = (i / sides) * Math.PI * 2;
      return m.transformPoint(new pc.Vec3(Math.cos(a) * 0.5, y, Math.sin(a) * 0.5));
    });
    const lo = ring(-0.5), hi = ring(0.5);
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      this.quad(mat, lo[j], lo[i], hi[i], hi[j]);
    }
    const cap = (r: pc.Vec3[], up: boolean) => {
      const ctr = r.reduce((s, v) => s.add(v), new pc.Vec3()).mulScalar(1 / sides);
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        if (up) this.quad(mat, ctr, r[j], r[i], r[i]);
        else this.quad(mat, ctr, r[i], r[j], r[j]);
      }
    };
    cap(hi, true);
    cap(lo, false);
  }
}

/** Basis for a wall face: t along the wall, n out of it. */
export function frame(origin: pc.Vec3, t: pc.Vec3, n: pc.Vec3, local: [number, number, number], size: [number, number, number], tilt = 0): pc.Mat4 {
  const up = new pc.Vec3(0, 1, 0);
  // Optional tilt about t (awnings slope down and out).
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const n2 = n.clone().mulScalar(ct).add(up.clone().mulScalar(-st));
  const u2 = up.clone().mulScalar(ct).add(n.clone().mulScalar(st));
  const p = origin.clone().add(t.clone().mulScalar(local[0])).add(up.clone().mulScalar(local[1])).add(n.clone().mulScalar(local[2]));
  const m = new pc.Mat4();
  const d = m.data;
  d[0] = t.x * size[0]; d[1] = t.y * size[0]; d[2] = t.z * size[0]; d[3] = 0;
  d[4] = u2.x * size[1]; d[5] = u2.y * size[1]; d[6] = u2.z * size[1]; d[7] = 0;
  d[8] = n2.x * size[2]; d[9] = n2.y * size[2]; d[10] = n2.z * size[2]; d[11] = 0;
  d[12] = p.x; d[13] = p.y; d[14] = p.z; d[15] = 1;
  return m;
}

export function hash(x: number, z: number, salt: number): number {
  let h = (Math.round(x) * 73856093) ^ (Math.round(z) * 19349663) ^ (salt * 83492791);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Materials made here, without a picture of the set. */
const PLAIN = new Set(['void', 'cable', 'glass', 'glowWarm', 'glowCool', 'hazard', 'leaf']);
const GLOW = new Set(['glowWarm', 'glowCool', 'o:led', 'o:lens', 'o:screens']);
/** Throws no shadow of its own. */
const THIN = new Set(['drift', 'cable', 'hazard', 'snow', 'moss', 'leaf', 'ice', 'o:bush', 'o:plant', 'o:art', 'o:fluted', 'o:glass', 'o:keys']);
const AWNING_MATS = ['clothCream', 'clothSand'];

export function buildDecor(
  app: pc.AppBase, map: MapDef, texScale: (mat: string) => number, light: Lightmap,
): (materials: Map<string, pc.StandardMaterial>) => pc.Entity {
  const solidSun = (x: number, y: number, z: number) => light.reaches(world, x, y, z);
  const world = new CollisionWorld(map.brushes);
  const tr = createTrace();
  const zero = vec3(), ground = groundAt(map);
  const solid = (x: number, y: number, z: number) => world.testPosition(vec3(x, y, z), zero, zero, tr);
  const B = new Batcher((m) => (m.startsWith('cloth') || m.startsWith('o:') || PLAIN.has(m) ? 64 : texScale(m === 'drift' ? 'sand' : m)), light, chunkOf(map));

  const look = themeOf(map), G = new Glow(light);
  buildBackdrop(G, map, look);
  if (look.dress === 'office') dressOffice(B, G, map);
  else if (look.dress === 'works') dressWorks(B, map, world, ground);
  else if (look.dress === 'polar') { dressWorks(B, map, world, ground, G); dressPolar(B, map, world, ground); }
  else if (look.dress === 'temple') {
    dressTemple(B, G, map, world, ground);
    dressFittings(B, map, world, G);
  } else for (const brush of map.brushes) {
    if (brush.invisible || !look.walls.has(brush.material) || brush.min.y > 0 || brush.max.y < 200) continue;
    const sides: { n: pc.Vec3; t: pc.Vec3; at: (s: number) => pc.Vec3; len: number }[] = [
      { n: new pc.Vec3(1, 0, 0), t: new pc.Vec3(0, 0, -1), len: brush.max.z - brush.min.z, at: (s) => new pc.Vec3(brush.max.x, 0, brush.max.z - s) },
      { n: new pc.Vec3(-1, 0, 0), t: new pc.Vec3(0, 0, 1), len: brush.max.z - brush.min.z, at: (s) => new pc.Vec3(brush.min.x, 0, brush.min.z + s) },
      { n: new pc.Vec3(0, 0, 1), t: new pc.Vec3(1, 0, 0), len: brush.max.x - brush.min.x, at: (s) => new pc.Vec3(brush.min.x + s, 0, brush.max.z) },
      { n: new pc.Vec3(0, 0, -1), t: new pc.Vec3(-1, 0, 0), len: brush.max.x - brush.min.x, at: (s) => new pc.Vec3(brush.max.x - s, 0, brush.min.z) },
    ];
    for (const side of sides) {
      const count = Math.floor(side.len / SEG);
      for (let i = 0; i < count; i++) {
        const o = side.at((i + 0.5) * SEG);
        const floor = ground(o.x + side.n.x * 24, o.z + side.n.z * 24);
        if (!floor?.level || floor.y > 60) continue;
        // Everything below is measured from the ground in front of the wall.
        o.y = floor.y;
        const top = brush.max.y - floor.y;
        const out = (d: number, y: number) => [o.x + side.n.x * d, o.y + y, o.z + side.n.z * d] as const;
        // Exposed: open air in front at standing and window height, ground below, room to stand.
        if (solid(...out(6, 40)) || solid(...out(6, 210)) || solid(...out(64, 40)) || solid(...out(-4, 40)) === false) continue;
        const F = (local: [number, number, number], size: [number, number, number], tilt = 0) => frame(o, side.t, side.n, local, size, tilt);
        const r = (salt: number) => hash(o.x, o.z, salt);
        const tall = top >= 250;

        // Roof beams (vigas) under the cap.
        if (tall && r(1) < 0.3) {
          for (const dx of [-40, 0, 40]) {
            B.cylinder('door', F([dx, top - 30, 7], [7, 7, 14]).mul(new pc.Mat4().setFromEulerAngles(90, 0, 0)));
          }
        }
        // Window with frame, sill, and shutters (open or closed).
        if (tall && r(2) < 0.28) {
          const wy = 196;
          B.box('void', F([0, wy, 0.4], [38, 54, 1]));
          B.box('trim', F([0, wy + 30, 1.5], [48, 6, 3]));
          B.box('trim', F([0, wy - 30, 2.5], [52, 5, 6]));
          B.box('trim', F([-22, wy, 1.5], [5, 58, 3]));
          B.box('trim', F([22, wy, 1.5], [5, 58, 3]));
          const paint = 'door';
          if (r(4) < 0.35) {
            B.box(paint, F([-9.5, wy, 1.6], [18.5, 52, 1.2]));
            B.box(paint, F([9.5, wy, 1.6], [18.5, 52, 1.2]));
          } else {
            B.box(paint, F([-35, wy, 1.2], [20, 52, 1.2]));
            B.box(paint, F([35, wy, 1.2], [20, 52, 1.2]));
          }
        }
        // Door (flush, 2 units proud) with frame and step stone, sometimes an awning above.
        const door = r(5) < 0.08;
        if (door) {
          const paint = 'door';
          B.box(paint, F([0, 54, 1.5], [52, 108, 3])); // proud of the 2 unit plinth
          B.box('trim', F([0, 111, 1.5], [64, 8, 3]));
          B.box('trim', F([-29, 54, 2], [6, 108, 4]));
          B.box('trim', F([29, 54, 2], [6, 108, 4]));
          B.box('door', F([18, 56, 3.6], [3, 3, 1.5])); // handle
        }
        if ((door && r(7) < 0.7) || r(8) < 0.03) {
          const cloth = AWNING_MATS[Math.floor(r(9) * AWNING_MATS.length)];
          B.box(cloth, F([0, 150, 20], [90, 1, 42], 0.38));
          for (const dx of [-44, 44]) B.cylinder('door', F([dx, 140, 36], [1.5, 22, 1.5]).mul(new pc.Mat4().setFromEulerAngles(25, 0, 0)));
        }
        // Sand drift against the wall base: a long low wedge.
        if (look.drifts && r(10) < 0.4) {
          const h = 5 + r(11) * 4, d = 26 + r(12) * 18;
          const P = (a: number, y: number, z: number) => o.clone().add(side.t.clone().mulScalar(a)).add(new pc.Vec3(0, y, 0)).add(side.n.clone().mulScalar(z));
          const L = SEG / 2 - 6;
          B.quad('drift', P(-L, h, 0), P(-L, 0, d), P(L, 0, d), P(L, h, 0));
          B.quad('drift', P(-L, 0, 0), P(-L, 0, d), P(-L, h, 0), P(-L, h, 0));
          B.quad('drift', P(L, 0, 0), P(L, h, 0), P(L, 0, d), P(L, 0, d));
        }
        // Sagging cable to the wall opposite, when there is one within reach.
        if (r(13) < 0.12) {
          const a = vec3(...out(1, 236)), b = vec3(...out(520, 236));
          world.trace(a, b, zero, zero, tr);
          if (tr.fraction < 1 && tr.fraction * 520 > 160) {
            const far = tr.fraction * 520, N = 8;
            let prev = new pc.Vec3(...out(1, 236));
            for (let k = 1; k <= N; k++) {
              const s = k / N, sag = 4 * 26 * s * (1 - s);
              const cur = new pc.Vec3(...out(1 + far * s, 236 - sag));
              const mid = prev.clone().add(cur).mulScalar(0.5);
              const dir = cur.clone().sub(prev);
              const m = new pc.Mat4().setLookAt(mid, mid.clone().add(dir), Math.abs(dir.y) > 0.99 * dir.length() ? new pc.Vec3(1, 0, 0) : new pc.Vec3(0, 1, 0));
              B.cylinder('cable', m.mul(new pc.Mat4().setScale(0.9, 0.9, dir.length())).mul(new pc.Mat4().setFromEulerAngles(90, 0, 0)), 5);
              prev = cur;
            }
          }
        }
      }
    }
  }

  return (materials) => {
  const extra = extraMaterials(app.graphicsDevice, materials);
  if (look.dress === 'office') for (const [k, m] of officeMaterials(app.graphicsDevice, materials)) extra.set(k, m);
  const root = new pc.Entity('decor');
  for (const [chunk, g] of B.groups) {
    const key = chunk.split('|')[0];
    const mesh = new pc.Mesh(app.graphicsDevice);
    mesh.setPositions(g.pos);
    mesh.setNormals(g.nrm);
    mesh.setUvs(0, g.uv);
    mesh.setUvs(1, g.uv1);
    mesh.setColors32(new Uint8Array((g.pos.length / 3) * 4).fill(255));
    mesh.setIndices(g.pos.length / 3 > 65535 ? new Uint32Array(g.idx) : new Uint16Array(g.idx));
    mesh.setVertexStream(pc.SEMANTIC_TANGENT, pc.calculateTangents(g.pos, g.nrm, g.uv, g.idx), 4);
    mesh.update(pc.PRIMITIVE_TRIANGLES);
    const mat = extra.get(key) ?? materials.get(key) ?? materials.values().next().value!;
    const e = new pc.Entity(`decor:${key}`);
    if (!GLOW.has(key)) light.apply(mat);
    const mi = new pc.MeshInstance(mesh, mat);
    e.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false, isStatic: true });
    mi.mask = MASK_BAKED; // after addComponent, which resets it
    root.addChild(e);
  }
  const shining = G.build(app);
  if (shining) root.addChild(shining);
  for (const s of map.signs ?? []) root.addChild(sign(app, s, solidSun, look.letters));
  return root;
  };
}

/** Site letter with an arrow, sprayed on a wall. */
function sign(app: pc.AppBase, s: NonNullable<MapDef['signs']>[number], sunAt: (x: number, y: number, z: number) => boolean, letters: 'paint' | 'clean' = 'paint'): pc.Entity {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = g.strokeStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '900 170px "Arial Black", Impact, sans-serif';
  g.fillText(s.text, 128, 84);
  g.translate(128, 206);
  g.rotate(s.arrow === 'left' ? Math.PI : s.arrow === 'up' ? -Math.PI / 2 : 0);
  const long = s.arrow === 'up' ? 44 : 84;
  g.lineWidth = 18;
  g.beginPath(); g.moveTo(-long, 0); g.lineTo(long - 24, 0); g.stroke();
  g.beginPath(); g.moveTo(long, 0); g.lineTo(long - 34, -30); g.lineTo(long - 34, 30); g.fill();
  // Worn paint: bite small holes out of the shape.
  g.resetTransform();
  g.globalCompositeOperation = 'destination-out';
  if (letters !== 'clean') for (let i = 0; i < 260; i++) { g.globalAlpha = 0.25 + hash(i, s.x, 1) * 0.6; g.beginPath(); g.arc(hash(i, s.z, 2) * 256, hash(i, s.x, 3) * 256, 1 + hash(i, s.z, 4) * 5, 0, 7); g.fill(); }
  const tex = new pc.Texture(app.graphicsDevice, { name: `sign-${s.text}`, width: 256, height: 256, format: pc.PIXELFORMAT_RGBA8, mipmaps: true, addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE });
  tex.setSource(c);
  const m = new pc.StandardMaterial();
  m.diffuse = s.text === 'A' ? new pc.Color(0.5, 0.05, 0.03) : new pc.Color(0.04, 0.08, 0.2);
  m.opacityMap = tex;
  m.opacityMapChannel = 'a';
  m.blendType = pc.BLEND_NORMAL;
  m.depthWrite = false;
  m.useMetalness = true;
  m.metalness = 0;
  m.gloss = 0.1;
  m.update();
  const e = new pc.Entity(`sign:${s.text}`), face = new pc.Entity();
  face.addComponent('render', { type: 'plane', material: m, castShadows: false, receiveShadows: false });
  face.setLocalEulerAngles(90, 0, 0);
  face.setLocalScale(112, 1, 112);
  e.addChild(face);
  const r = (s.yaw * Math.PI) / 180;
  e.setPosition(s.x + Math.sin(r) * 0.6, s.y, s.z + Math.cos(r) * 0.6);
  e.setEulerAngles(0, s.yaw, 0);
  setSunlit([face.render as pc.RenderComponent], sunAt(s.x + Math.sin(r) * 4, s.y, s.z + Math.cos(r) * 4));
  return e;
}

/** Cloth, window void and cable materials (fabric weave from the CC0 set, own colours). */
function extraMaterials(device: pc.GraphicsDevice, materials: Map<string, pc.StandardMaterial>): Map<string, pc.StandardMaterial> {
  const out = new Map<string, pc.StandardMaterial>();
  const fabric = materials.get('fabric');
  const mk = (name: string, rgb: [number, number, number], gloss: number, weave: boolean) => {
    const m = new pc.StandardMaterial();
    m.name = name;
    m.diffuse = new pc.Color(...rgb);
    m.useMetalness = true;
    m.metalness = 0;
    m.gloss = gloss;
    if (weave && fabric?.normalMap) {
      m.normalMap = fabric.normalMap;
      m.normalMapTiling = new pc.Vec2(3, 3);
    }
    m.cull = pc.CULLFACE_NONE;
    m.update();
    out.set(name, m);
  };
  const ground = materials.get('sand');
  if (ground) {
    const d = ground.clone();
    d.name = 'drift';
    d.diffuseVertexColor = false;
    d.cull = pc.CULLFACE_NONE;
    d.update();
    out.set('drift', d);
  }
  mk('clothCream', [0.62, 0.55, 0.42], 0.2, true);
  mk('clothSand', [0.5, 0.38, 0.22], 0.2, true);
  mk('leaf', [0.75, 0.8, 0.62], 0.25, false);
  const leaf = out.get('leaf')!;
  leaf.diffuseMap = leaf.opacityMap = leaves(device);
  leaf.opacityMapChannel = 'a';
  leaf.alphaTest = 0.45;
  mk('void', [0.012, 0.011, 0.01], 0.3, false);
  mk('cable', [0.02, 0.02, 0.02], 0.4, false);
  mk('glass', [0.03, 0.045, 0.05], 0.93, false);
  mk('hazard', [1, 1, 1], 0.35, false);
  out.get('hazard')!.diffuseMap = stripes(device);
  for (const [name, r, g, b] of [['glowWarm', 1, 0.78, 0.48], ['glowCool', 0.86, 0.95, 1]] as const) {
    const m = new pc.StandardMaterial();
    m.name = name;
    m.useLighting = false;
    m.diffuse = new pc.Color(0, 0, 0);
    m.emissive = new pc.Color(r, g, b);
    m.emissiveIntensity = 5;
    pinUnlit(m);
    out.set(name, m);
  }
  for (const m of out.values()) m.update();
  return out;
}

/** Creeper: leaves with gaps between them. */
function leaves(device: pc.GraphicsDevice): pc.Texture {
  const c = document.createElement('canvas'), S = 256;
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 230; i++) {
    const x = hash(i, 1, 1) * S, y = hash(i, 2, 2) * S, r = 8 + hash(i, 3, 3) * 10, a = 0.6 + hash(i, 4, 4) * 2, l = 0.45 + 0.55 * (i / 230) + (hash(i, 5, 5) - 0.5) * 0.25;
    g.fillStyle = `rgb(${Math.round(58 + 74 * l)},${Math.round(96 + 104 * l)},${Math.round(34 + 34 * l)})`;
    // Drawn again beyond each edge, so that the picture repeats.
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) { g.save(); g.translate(x + dx, y + dy); g.rotate(a); g.beginPath(); g.moveTo(r, 0); g.quadraticCurveTo(0, r * 0.7, -r, 0); g.quadraticCurveTo(0, -r * 0.7, r, 0); g.fill(); g.restore(); }
  }
  const t = new pc.Texture(device, { name: 'leaves', width: S, height: S, format: pc.PIXELFORMAT_SRGBA8, mipmaps: true, anisotropy: 8, addressU: pc.ADDRESS_REPEAT, addressV: pc.ADDRESS_REPEAT });
  t.setSource(c);
  return t;
}

/** Worn black and yellow warning stripes. */
function stripes(device: pc.GraphicsDevice): pc.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#b98a1c'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#1b1a18';
  for (let i = -128; i < 128; i += 64) { g.beginPath(); g.moveTo(i, 128); g.lineTo(i + 32, 128); g.lineTo(i + 160, 0); g.lineTo(i + 128, 0); g.fill(); }
  for (let i = 0; i < 420; i++) { g.globalAlpha = 0.15 + hash(i, 3, 1) * 0.5; g.fillStyle = hash(i, 5, 2) < 0.5 ? '#4a4844' : '#6b675f'; g.beginPath(); g.arc(hash(i, 7, 3) * 128, hash(i, 9, 4) * 128, 0.5 + hash(i, 11, 5) * 3, 0, 7); g.fill(); }
  const t = new pc.Texture(device, { name: 'stripes', width: 128, height: 128, format: pc.PIXELFORMAT_SRGBA8, mipmaps: true, anisotropy: 8, addressU: pc.ADDRESS_REPEAT, addressV: pc.ADDRESS_REPEAT });
  t.setSource(c);
  return t;
}
