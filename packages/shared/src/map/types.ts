import type { Vec3 } from '../math/vec3.ts';
import type { Brush } from '../physics/brush.ts';
import type { Piece, Soffit } from './furniture.ts';
import type { PropPlacement } from './props.ts';

export type Team = 'T' | 'CT' | 'any';

export interface SpawnPoint {
  pos: Vec3;
  yaw: number;
  team: Team;
}

/** A straight, obstacle-free segment a practice bot patrols (strafes) along. */
export interface BotLane {
  a: Vec3;
  b: Vec3;
  /** Default facing while idle. */
  yaw: number;
}

export interface Zone {
  min: Vec3;
  max: Vec3;
}

/** An electric lamp. Its light is baked; `color` is linear, brightness included. */
export interface Lamp { pos: Vec3; color: [number, number, number]; kind: 'pendant' | 'tube' | 'wall' | 'down' | 'spot' | 'cove'; /** Way it faces (wall) or runs (tube, 0 = along X), degrees. */ yaw?: number }
/** Roof truss between two points at the height of its upper beam. Looks only, so keep it out of reach. */
export interface Truss { a: Vec3; b: Vec3; h: number }
/** Pipe run through the given points. Looks only: out of reach or flat against a wall. */
export interface Pipe { points: Vec3[]; r: number; material: string }

export interface MapDef {
  name: string;
  /** Sets colours, fog, sun strength and the kind of dressing on the walls. */
  theme?: 'desert' | 'industrial' | 'neon' | 'temple' | 'moon' | 'polar' | 'office';
  /** Camera behind the menu. */
  view: { pos: Vec3; yaw: number; pitch: number };
  lamps?: Lamp[];
  trusses?: Truss[];
  pipes?: Pipe[];
  brushes: Brush[];
  spawns: SpawnPoint[];
  /** Sun direction (towards the light), for renderer + later baked lighting. */
  sunDir: Vec3;
  botLanes?: BotLane[];
  /** Points of interest bots travel between. */
  hotspots?: Vec3[];
  bombsites?: { A: Zone; B: Zone };
  /** Letters painted on walls: position on the wall, `yaw` the way the wall faces (0 = +Z, 90 = +X). */
  signs?: { text: string; x: number; y: number; z: number; yaw: number; arrow: 'left' | 'right' | 'up' }[];
  /** Rendered models; their collision brushes are already in `brushes`. */
  props?: PropPlacement[];
  /** Office furniture and lowered ceilings; their collision is in `brushes` too. */
  pieces?: Piece[];
  soffits?: Soffit[];
}
