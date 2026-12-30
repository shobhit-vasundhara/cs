import { type Vec3, vec3, cross, dot } from '../math/vec3.ts';

/** Materials that ring, throw sparks and let rifle rounds through when thin. */
export const METALS: ReadonlySet<string> = new Set(['metal', 'plate', 'steel', 'rust', 'yellow', 'cladding', 'roofing', 'blue', 'red', 'green', 'blueframe', 'redframe', 'greenframe', 'frostclad']);

/** Half-space n·p <= d is solid. Normal points outward. */
export interface Plane {
  n: Vec3;
  d: number;
}

/** Renderable convex polygon of a brush. Vertices CCW when seen from outside. */
export interface BrushFace {
  verts: Vec3[];
  normal: Vec3;
}

export interface Brush {
  planes: Plane[];
  faces: BrushFace[];
  min: Vec3;
  max: Vec3;
  /** Material key; the renderer maps it to a material, audio to a surface type. */
  material: string;
  /** Collision-only brushes (player clips) are not rendered. */
  invisible?: boolean;
  /** Window glass: it stops people and grenades, but neither shots nor sight. */
  pane?: boolean;
}

/**
 * Build a convex brush from vertices + face index lists. Face winding and
 * normal direction are fixed up automatically. Axial bevel planes (the AABB)
 * are appended so swept-box traces against sloped faces stay exact.
 */
export function convexBrush(points: Vec3[], faceIdx: number[][], material: string): Brush {
  const min = vec3(Infinity, Infinity, Infinity);
  const max = vec3(-Infinity, -Infinity, -Infinity);
  const centroid = vec3();
  for (const p of points) {
    min.x = Math.min(min.x, p.x); min.y = Math.min(min.y, p.y); min.z = Math.min(min.z, p.z);
    max.x = Math.max(max.x, p.x); max.y = Math.max(max.y, p.y); max.z = Math.max(max.z, p.z);
    centroid.x += p.x / points.length; centroid.y += p.y / points.length; centroid.z += p.z / points.length;
  }

  const planes: Plane[] = [];
  const faces: BrushFace[] = [];
  const e1 = vec3();
  const e2 = vec3();
  for (const idx of faceIdx) {
    let verts = idx.map((i) => points[i]);
    const a = verts[0], b = verts[1], c = verts[2];
    e1.x = b.x - a.x; e1.y = b.y - a.y; e1.z = b.z - a.z;
    e2.x = c.x - a.x; e2.y = c.y - a.y; e2.z = c.z - a.z;
    const n = cross(vec3(), e1, e2);
    const len = Math.hypot(n.x, n.y, n.z);
    n.x /= len; n.y /= len; n.z /= len;
    const toFace = vec3(a.x - centroid.x, a.y - centroid.y, a.z - centroid.z);
    if (dot(n, toFace) < 0) {
      n.x = -n.x; n.y = -n.y; n.z = -n.z;
      verts = verts.slice().reverse();
    }
    cleanNormal(n);
    planes.push({ n, d: dot(n, a) });
    faces.push({ verts: verts.map((v) => vec3(v.x, v.y, v.z)), normal: n });
  }

  // Axial bevels.
  const bevels: Plane[] = [
    { n: vec3(1, 0, 0), d: max.x }, { n: vec3(-1, 0, 0), d: -min.x },
    { n: vec3(0, 1, 0), d: max.y }, { n: vec3(0, -1, 0), d: -min.y },
    { n: vec3(0, 0, 1), d: max.z }, { n: vec3(0, 0, -1), d: -min.z },
  ];
  for (const b of bevels) {
    const dup = planes.some((p) => dot(p.n, b.n) > 0.9999 && Math.abs(p.d - b.d) < 1e-6);
    if (!dup) planes.push(b);
  }

  return { planes, faces, min, max, material };
}

function cleanNormal(n: Vec3): void {
  if (Math.abs(n.x) < 1e-9) n.x = 0;
  if (Math.abs(n.y) < 1e-9) n.y = 0;
  if (Math.abs(n.z) < 1e-9) n.z = 0;
}

const BOX_FACES = [
  [0, 1, 3, 2], // -x
  [4, 6, 7, 5], // +x
  [0, 4, 5, 1], // -y
  [2, 3, 7, 6], // +y
  [0, 2, 6, 4], // -z
  [1, 5, 7, 3], // +z
];

/** Axis-aligned box brush from two corners. */
export function boxBrush(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, material: string): Brush {
  const lx = Math.min(x0, x1), hx = Math.max(x0, x1);
  const ly = Math.min(y0, y1), hy = Math.max(y0, y1);
  const lz = Math.min(z0, z1), hz = Math.max(z0, z1);
  const pts: Vec3[] = [];
  for (const x of [lx, hx]) for (const y of [ly, hy]) for (const z of [lz, hz]) pts.push(vec3(x, y, z));
  return convexBrush(pts, BOX_FACES, material);
}

export type RampDir = '+x' | '-x' | '+z' | '-z';

/**
 * Ramp (wedge) occupying the given box, bottom at y0, rising to y1 towards `rise`.
 * Slope edges are axis-aligned, so the axial bevels make box traces exact.
 */
export function rampBrush(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, rise: RampDir, material: string): Brush {
  const lx = Math.min(x0, x1), hx = Math.max(x0, x1);
  const ly = Math.min(y0, y1), hy = Math.max(y0, y1);
  const lz = Math.min(z0, z1), hz = Math.max(z0, z1);
  // Bottom 4 corners then the 2 top corners on the high edge.
  const bottom = [vec3(lx, ly, lz), vec3(hx, ly, lz), vec3(hx, ly, hz), vec3(lx, ly, hz)];
  let top: Vec3[];
  let sideA: number[], sideB: number[], back: number[], slope: number[];
  switch (rise) {
    case '+x':
      top = [vec3(hx, hy, lz), vec3(hx, hy, hz)];
      back = [1, 2, 5, 4]; slope = [0, 3, 5, 4]; sideA = [0, 1, 4]; sideB = [3, 2, 5];
      break;
    case '-x':
      top = [vec3(lx, hy, lz), vec3(lx, hy, hz)];
      back = [0, 3, 5, 4]; slope = [1, 2, 5, 4]; sideA = [0, 1, 4]; sideB = [3, 2, 5];
      break;
    case '+z':
      top = [vec3(lx, hy, hz), vec3(hx, hy, hz)];
      back = [3, 2, 5, 4]; slope = [0, 1, 5, 4]; sideA = [0, 3, 4]; sideB = [1, 2, 5];
      break;
    case '-z':
      top = [vec3(lx, hy, lz), vec3(hx, hy, lz)];
      back = [0, 1, 5, 4]; slope = [3, 2, 5, 4]; sideA = [0, 3, 4]; sideB = [1, 2, 5];
      break;
  }
  return convexBrush([...bottom, ...top], [[0, 1, 2, 3], back, slope, sideA, sideB], material);
}

/** Upright block over a convex outline of [x, z] points. */
export function prismBrush(outline: [number, number][], y0: number, y1: number, material: string): Brush {
  const n = outline.length, id = outline.map((_, i) => i);
  return convexBrush([y0, y1].flatMap((y) => outline.map(([x, z]) => vec3(x, y, z))), [id, id.map((i) => i + n), ...id.map((i) => [i, (i + 1) % n, ((i + 1) % n) + n, i + n])], material);
}

/** Upright round column with flat sides; `r1` is the radius at the top. */
export function cylinderBrush(x: number, z: number, r: number, y0: number, y1: number, material: string, sides = 16, r1 = r): Brush {
  const ring = (y: number, q: number) => Array.from({ length: sides }, (_, i) => { const a = ((i + 0.5) / sides) * Math.PI * 2; return vec3(x + Math.cos(a) * q, y, z + Math.sin(a) * q); });
  const id = Array.from({ length: sides }, (_, i) => i);
  return convexBrush([...ring(y0, r), ...ring(y1, r1)], [id, id.map((i) => i + sides), ...id.map((i) => [i, (i + 1) % sides, ((i + 1) % sides) + sides, i + sides])], material);
}
