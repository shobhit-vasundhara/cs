import { boxBrush, type Brush } from '../physics/brush.ts';

/**
 * Prop models (CC0 Poly Haven glTF) with their measured bounds in metres.
 * The shared map owns placement and collision; the client only renders.
 */
export const PROP_MODELS = {
  Barrel_01: { size: [0.565, 0.88, 0.565], material: 'metal' },
  barrel_03: { size: [0.635, 0.93, 0.637], material: 'metal' },
  old_military_crate: { size: [0.93, 0.36, 0.68], material: 'wood' },
  cement_bag: { size: [0.46, 0.18, 0.7], material: 'sand' },
  old_tyre: { size: [0.6, 0.6, 0.165], material: 'metal' },
  metal_jerrycan_green: { size: [0.35, 0.52, 0.17], material: 'metal' },
  cardboard_box_01: { size: [0.386, 0.343, 0.516], material: 'wood' },
  concrete_road_barrier_02: { size: [1.565, 1.112, 0.442], material: 'concrete' },
  ceramic_pot: { size: [0.656, 0.372, 0.502], material: 'concrete' },
  wooden_crate_02: { size: [0.529, 0.469, 1.166], material: 'wood' },
} as const satisfies Record<string, { size: readonly [number, number, number]; material: string }>;

export type PropModel = keyof typeof PROP_MODELS;

/** Game units per metre for props (1u ~ 1 inch, slightly oversized like GoldSrc props). */
export const PROP_UNITS_PER_M = 39.37 * 1.25;

export interface PropPlacement {
  model: PropModel;
  x: number;
  y: number;
  z: number;
  /** Degrees, multiple of 90 (collision box is axis-aligned). */
  yaw: number;
  /** Lay the model on its side (tyres): rotates 90 degrees about X. */
  lying?: boolean;
  scale?: number;
}

/** Axis-aligned collision brush for a prop, invisible (the client renders the model). */
export function propBrush(p: PropPlacement): Brush {
  const s = PROP_UNITS_PER_M * (p.scale ?? 1);
  let [w, h, d] = PROP_MODELS[p.model].size.map((v) => v * s);
  if (p.lying) [h, d] = [d, h];
  if (Math.round(p.yaw / 90) % 2 !== 0) [w, d] = [d, w];
  const b = boxBrush(p.x - w / 2, p.y, p.z - d / 2, p.x + w / 2, p.y + h, p.z + d / 2, PROP_MODELS[p.model].material);
  b.invisible = true;
  return b;
}
