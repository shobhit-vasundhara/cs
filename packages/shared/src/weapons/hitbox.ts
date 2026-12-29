import type { Vec3 } from '../math/vec3.ts';
import type { HitGroup } from './defs.ts';

/** Box in the player's local frame (feet origin, facing -Z at yaw 0). */
export interface HitBox {
  group: HitGroup;
  c: [number, number, number];
  h: [number, number, number];
}

/**
 * Fitted to the bones of the drawn soldier (rifle held up, left foot forward), standing still and running together:
 * a runner's head is some 7 units ahead of a standing one's. Refit them when the poses in the client's character.ts change.
 */
const STAND: HitBox[] = [
  { group: 'head', c: [3, 63.5, -5], h: [6, 6.5, 8] },
  { group: 'chest', c: [0, 50.5, 0], h: [10, 7.5, 6.5] },
  { group: 'stomach', c: [0, 36.5, 0], h: [8.5, 6.5, 6] },
  { group: 'arm', c: [-4.5, 53, -10], h: [4.5, 4, 8] },
  { group: 'arm', c: [7, 52, 0], h: [4.5, 5, 9] },
  { group: 'leg', c: [-5.5, 15, 0], h: [4.5, 15, 9] },
  { group: 'leg', c: [5.5, 15, 1], h: [4.5, 15, 10] },
];

const DUCK: HitBox[] = [
  { group: 'head', c: [3, 41, -8], h: [6, 6.5, 7.5] },
  { group: 'chest', c: [-1, 31.5, 3], h: [10, 6.5, 7.5] },
  { group: 'stomach', c: [-1, 20, 7], h: [8.5, 6, 7.5] },
  { group: 'arm', c: [-5.5, 33, -10], h: [4.5, 4, 8] },
  { group: 'arm', c: [7, 33, -1], h: [4, 4, 9] },
  { group: 'leg', c: [-7.5, 12, -5], h: [5, 12, 9] },
  { group: 'leg', c: [7.5, 9, 1], h: [5, 9, 11] },
];

export function hitboxesFor(ducked: boolean): readonly HitBox[] {
  return ducked ? DUCK : STAND;
}

export interface BodyHit {
  t: number;
  group: HitGroup;
}

/**
 * Ray against a player's hitboxes. The ray is moved into the body's local
 * frame (translate to feet, rotate by -yaw), then slab-tested per box.
 * Returns the nearest hit within maxT, or null.
 */
export function rayVsBody(
  o: Vec3, d: Vec3, maxT: number,
  feet: Vec3, yawDeg: number, ducked: boolean, out: BodyHit,
): BodyHit | null {
  // Quick reject against a bounding sphere around the body.
  const cx = feet.x - o.x, cy = feet.y + 36 - o.y, cz = feet.z - o.z;
  const tc = cx * d.x + cy * d.y + cz * d.z;
  const distSq = cx * cx + cy * cy + cz * cz - tc * tc;
  if (distSq > 48 * 48 || tc < -48 || tc > maxT + 48) return null;

  const yaw = (-yawDeg * Math.PI) / 180;
  const s = Math.sin(yaw), c = Math.cos(yaw);
  // Rotation about Y: x' = x c + z s, z' = -x s + z c
  const ox = o.x - feet.x, oy = o.y - feet.y, oz = o.z - feet.z;
  const lox = ox * c + oz * s, loz = -ox * s + oz * c;
  const ldx = d.x * c + d.z * s, ldz = -d.x * s + d.z * c;

  let best = maxT;
  let group: HitGroup | null = null;
  for (const b of hitboxesFor(ducked)) {
    const t = slab(lox, oy, loz, ldx, d.y, ldz, b);
    if (t >= 0 && t < best) {
      best = t;
      group = b.group;
    }
  }
  if (!group) return null;
  out.t = best;
  out.group = group;
  return out;
}

function slab(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, b: HitBox): number {
  let tmin = -Infinity, tmax = Infinity;
  const o = [ox, oy, oz], dd = [dx, dy, dz];
  for (let i = 0; i < 3; i++) {
    const lo = b.c[i] - b.h[i], hi = b.c[i] + b.h[i];
    if (Math.abs(dd[i]) < 1e-9) {
      if (o[i] < lo || o[i] > hi) return -1;
    } else {
      let t1 = (lo - o[i]) / dd[i], t2 = (hi - o[i]) / dd[i];
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return -1;
    }
  }
  if (tmax < 0) return -1;
  return tmin < 0 ? 0 : tmin;
}
