import type { Vec3 } from '../math/vec3.ts';
import { type Brush, METALS } from '../physics/brush.ts';
import { type CollisionWorld, createTrace } from '../physics/world.ts';

/** Thickest slab (units) a penetration-2 rifle round goes through, and the damage kept. */
const MATERIAL: Record<string, readonly [number, number]> = {
  wood: [66, 0.62], crate: [66, 0.62], door: [40, 0.7], doorpaint: [40, 0.7],
};
const METAL = [26, 0.45] as const;
const DEFAULT = [14, 0.4] as const;

/** Distance along the ray to where it leaves a convex brush it has entered. */
export function brushExit(b: Brush, o: Vec3, d: Vec3): number {
  let t = Infinity;
  for (const p of b.planes) {
    const nd = p.n.x * d.x + p.n.y * d.y + p.n.z * d.z;
    if (nd > 1e-6) t = Math.min(t, (p.d - (p.n.x * o.x + p.n.y * o.y + p.n.z * o.z)) / nd);
  }
  return t;
}

/** Damage multiplier after passing `thickness` of a material, or 0 if the round stops. */
export function penetrate(material: string, thickness: number, power: number): number {
  const [max, keep] = MATERIAL[material] ?? (METALS.has(material) ? METAL : DEFAULT);
  const limit = (max * power) / 2;
  if (power <= 0 || thickness > limit) return 0;
  return keep * (1 - 0.35 * (thickness / limit));
}

export interface WorldImpact { pos: Vec3; normal: Vec3; material: string }

/**
 * World surfaces a bullet marks, for local (predicted) effects. `stopAt` is the
 * distance to the first body hit, past which nothing is drawn.
 */
export function traceImpacts(world: CollisionWorld, o: Vec3, d: Vec3, range: number, power: number, stopAt: number, out: WorldImpact[]): Vec3 {
  const tr = createTrace(), zero = { x: 0, y: 0, z: 0 };
  let p = o, gone = 0;
  out.length = 0;
  for (let i = 0; i < 3; i++) {
    const left = Math.min(range, stopAt) - gone;
    if (left <= 0) break;
    world.trace(p, along(p, d, left), zero, zero, tr);
    if (tr.startSolid || tr.fraction === 1) { p = along(p, d, left); break; }
    const b = world.brushes[tr.brush], at = along(p, d, tr.fraction * left);
    out.push({ pos: at, normal: { x: tr.normal.x, y: tr.normal.y, z: tr.normal.z }, material: b.material });
    const thick = brushExit(b, at, d);
    if (!Number.isFinite(thick) || penetrate(b.material, thick, power) <= 0) return at;
    gone += tr.fraction * left + thick + 0.1;
    p = along(at, d, thick + 0.1);
    out.push({ pos: p, normal: d, material: b.material });
  }
  return p;
}

const along = (o: Vec3, d: Vec3, t: number): Vec3 => ({ x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t });
