import * as pc from 'playcanvas';
import type { MapDef } from '@sandline/shared/map/types.ts';
import { boxBrush, type Brush, type BrushFace } from '@sandline/shared/physics/brush.ts';
import { type Chart, type Lightmap, MASK_BAKED } from './lightmap.ts';
import { groundAt } from './floor.ts';
import { type Theme, themeOf } from './themes.ts';
import { type Vec3, vec3 } from '@sandline/shared/math/vec3.ts';

/** Side of the squares the map is cut into, so that what is out of view is not drawn and near ground hides far walls first. */
const CHUNK = 1536;

/**
 * Side of the squares for this map, 0 for none. Indoors nearly every square is in view from everywhere: cutting would hide
 * nothing and only make several times as many draw calls, which is what a slow processor or driver has least time for.
 */
export const chunkOf = (map: MapDef): number => (themeOf(map).indoor ? 0 : CHUNK);
export const squareOf = (side: number, x: number, z: number): string => (side ? `${Math.floor(x / side)},${Math.floor(z / side)}` : '');

/** The mesh a polygon with this centre belongs to. */
interface Pick { (x: number, z: number): Group; side: number }
interface Group { pos: number[]; nrm: number[]; uv: number[]; col: number[]; uv1: number[]; idx: number[] }

/**
 * Turn map brushes into render meshes: one merged mesh per material and
 * square of the map (see `chunkOf`), so draw calls do not grow with the brush count. UVs are world-planar on
 * the dominant normal axis, which keeps texel density uniform across brushes.
 *
 * Render-only detail (no effect on collision): a small per-building colour
 * variation, and stone caps and plinths on tall walls. Dirt and soft shade
 * where walls meet the ground come from the baked light.
 */
export function buildMapEntity(
  app: pc.AppBase, map: MapDef, texScale: (material: string) => number, light: Lightmap,
): (materials: Map<string, pc.StandardMaterial>) => pc.Entity {
  const ground = groundAt(map), look = themeOf(map), T = look.trim, side = chunkOf(map);
  const groups = new Map<string, Group>();
  const group = (mat: string): Pick => Object.assign((x: number, z: number) => {
    const key = `${mat}|${squareOf(side, x, z)}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { pos: [], nrm: [], uv: [], col: [], uv1: [], idx: [] }));
    return g;
  }, { side });

  let n = 0;
  for (const brush of map.brushes) {
    if (brush.invisible) continue;
    n++;
    const wall = look.walls.has(brush.material) && brush.min.y <= 0;
    // Small deterministic tint variation per brush, so buildings differ.
    const h = ((n * 2654435761) >>> 0) / 4294967296;
    const tint = 0.93 + h * 0.1;
    const tall = wall && brush.max.y >= 200;
    addBrush(group(brush.material), brush, texScale(brush.material), tint, light, tall);

    if (tall) {
      const cap = boxBrush(brush.min.x - 3, brush.max.y - 10, brush.min.z - 3, brush.max.x + 3, brush.max.y + 3, brush.max.z + 3, T);
      addBrush(group(T), cap, texScale(T), 1, light);
      addWallSides(group(brush.material), group(T), brush, texScale(brush.material), texScale(T), tint, light, ground, look);
    }
  }

  return finish(app, map, groups, light);
}

/** Meshes are made after the lightmap is packed: see world.ts. */
function finish(app: pc.AppBase, map: MapDef, groups: Map<string, Group>, light: Lightmap): (materials: Map<string, pc.StandardMaterial>) => pc.Entity {
  return (materials) => {
  const root = new pc.Entity(`map:${map.name}`);
  const fallback = materials.values().next().value as pc.StandardMaterial;
  for (const [key, g] of groups) {
    const mesh = new pc.Mesh(app.graphicsDevice);
    mesh.setPositions(g.pos);
    mesh.setNormals(g.nrm);
    mesh.setUvs(0, g.uv);
    mesh.setUvs(1, g.uv1);
    mesh.setColors(g.col);
    mesh.setIndices(g.pos.length / 3 > 65535 ? new Uint32Array(g.idx) : new Uint16Array(g.idx));
    // Tangents for normal mapping.
    mesh.setVertexStream(pc.SEMANTIC_TANGENT, pc.calculateTangents(g.pos, g.nrm, g.uv, g.idx), 4);
    mesh.update(pc.PRIMITIVE_TRIANGLES);
    const mat = materials.get(key.split('|')[0]) ?? fallback;
    if (!mat.diffuseVertexColor) {
      mat.diffuseVertexColor = true;
      mat.update();
    }
    light.apply(mat);
    const mi = new pc.MeshInstance(mesh, mat);
    const e = new pc.Entity(`mat:${key}`);
    e.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false, isStatic: true });
    mi.mask = MASK_BAKED; // after addComponent, which resets it
    root.addChild(e);
  }
  return root;
  };
}

const RUN = 64;

/**
 * Sides of a tall wall. The ground in front of one wall may lie at several heights, so each side is cut into runs that
 * share a height; every run gets its own plinth, and nothing is drawn far below the ground.
 */
function addWallSides(g: Pick, trim: Pick, b: Brush, ts: number, trimTs: number, tint: number, light: Lightmap, ground: ReturnType<typeof groundAt>, look: Theme): void {
  const sides = [
    { n: vec3(1, 0, 0), len: b.max.z - b.min.z, at: (s: number, d: number) => [b.max.x + d, b.max.z - s] },
    { n: vec3(-1, 0, 0), len: b.max.z - b.min.z, at: (s: number, d: number) => [b.min.x - d, b.min.z + s] },
    { n: vec3(0, 0, 1), len: b.max.x - b.min.x, at: (s: number, d: number) => [b.min.x + s, b.max.z + d] },
    { n: vec3(0, 0, -1), len: b.max.x - b.min.x, at: (s: number, d: number) => [b.max.x - s, b.min.z - d] },
  ] as const;
  for (const side of sides) {
    const height = (i: number) => {
      const [x, z] = side.at(Math.min(side.len - 1, (i + 0.5) * RUN), 5), h = ground(x, z);
      return h && h.y < 100 ? h : null;
    };
    const count = Math.ceil(side.len / RUN);
    for (let i = 0; i < count;) {
      const h = height(i);
      let j = i + 1;
      for (; j < count; j++) { const k = height(j); if ((k?.y ?? null) !== (h?.y ?? null) || k?.level !== h?.level) break; }
      const s0 = i * RUN, s1 = Math.min(side.len, j * RUN);
      i = j;
      const quad = (d: number, y0: number, y1: number): Vec3[] => {
        const [ax, az] = side.at(s0, d), [bx, bz] = side.at(s1, d);
        return [vec3(ax, y0, az), vec3(bx, y0, bz), vec3(bx, y1, bz), vec3(ax, y1, az)];
      };
      // Behind another wall only the part above it can show.
      const base = h?.y ?? 0, bottom = Math.max(b.min.y, base - (h?.level ? 0 : 40)), face = { normal: side.n } as BrushFace;
      addPolygon(g, quad(0, bottom, b.max.y), face, ts, tint, light);
      if (!h?.level) continue;
      addPolygon(trim, quad(2, base, base + look.plinth), face, trimTs, 0.92, light);
      const [ax, az] = side.at(s0, 0), [bx, bz] = side.at(s1, 0), [cx, cz] = side.at(s1, 2), [dx, dz] = side.at(s0, 2), y = base + look.plinth;
      addPolygon(trim, [vec3(dx, y, dz), vec3(cx, y, cz), vec3(bx, y, bz), vec3(ax, y, az)], { normal: vec3(0, 1, 0) } as BrushFace, trimTs, 0.92, light);
    }
  }
}

function addBrush(g: Pick, brush: Brush, ts: number, tint: number, light: Lightmap, flatOnly = false): void {
  for (const face of brush.faces) {
    if (flatOnly && Math.abs(face.normal.y) < 0.5) continue;
    if (face.normal.y < -0.9 && brush.min.y < -90) continue; // undersides on or below the ground
    addPolygon(g, face.verts, face, ts, tint, light);
  }
}

function addPolygon(pick: Pick, verts: Vec3[], face: BrushFace, ts: number, tint: number, light: Lightmap): void {
  if (verts.length < 3) return;
  const n = face.normal;
  const chart = light.chart(verts, n);
  // Long faces are cut at the chunk borders; the pieces share one chart, so no seam shows in the light.
  for (const row of slice(verts, 'x', pick.side)) for (const piece of slice(row, 'z', pick.side)) addPiece(pick, piece, n, ts, tint, light, chart);
}

function addPiece(pick: Pick, verts: Vec3[], n: Vec3, ts: number, tint: number, light: Lightmap, chart: Chart): void {
  let mx = 0, mz = 0;
  for (const v of verts) { mx += v.x / verts.length; mz += v.z / verts.length; }
  const g = pick(mx, mz), ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z), first = g.pos.length / 3;
  for (const v of verts) {
    g.pos.push(v.x, v.y, v.z);
    g.nrm.push(n.x, n.y, n.z);
    let u: number, w: number;
    if (ay >= ax && ay >= az) { u = v.x; w = v.z; }
    else if (ax >= az) { u = v.z; w = v.y; }
    else { u = v.x; w = v.y; }
    g.uv.push(u / ts, w / ts);
    g.col.push(tint, tint, tint, 1);
  }
  light.add(verts, chart, g.uv1);
  // Fan triangulation; faces are convex and CCW from outside.
  for (let i = 1; i + 1 < verts.length; i++) g.idx.push(first, first + i, first + i + 1);
}

/** Cut a convex polygon at every chunk border along one axis. */
function slice(verts: Vec3[], k: 'x' | 'z', side: number): Vec3[][] {
  if (!side) return [verts];
  let lo = Infinity, hi = -Infinity;
  for (const v of verts) { lo = Math.min(lo, v[k]); hi = Math.max(hi, v[k]); }
  const out: Vec3[][] = [];
  let rest = verts;
  for (let at = (Math.floor(lo / side + 1e-6) + 1) * side; at < hi - 0.01; at += side) {
    const [below, above] = clip(rest, k, at);
    if (below.length >= 3) out.push(below);
    rest = above;
  }
  if (rest.length >= 3) out.push(rest);
  return out;
}

function clip(poly: Vec3[], k: 'x' | 'z', at: number): [Vec3[], Vec3[]] {
  const below: Vec3[] = [], above: Vec3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], da = a[k] - at, db = b[k] - at;
    if (da <= 0) below.push(a);
    if (da >= 0) above.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db), p = vec3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
      p[k] = at;
      below.push(p);
      above.push(p);
    }
  }
  return [below, above];
}
