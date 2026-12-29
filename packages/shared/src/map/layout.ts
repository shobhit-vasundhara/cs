import { type Vec3, vec3 } from '../math/vec3.ts';
import { type Brush, boxBrush, cylinderBrush, rampBrush, type RampDir } from '../physics/brush.ts';
import { type GridSpec, type Rect, mergeCells, rectBrush, validateGrid } from './grid-builder.ts';
import { type PropModel, type PropPlacement, propBrush } from './props.ts';
import type { BotLane, Lamp, MapDef, SpawnPoint, Zone } from './types.ts';

/**
 * Most maps are the same few things: floors, slopes, walls, doorways and roofs on a grid, then cover on top. A layout
 * says what each letter of the grid means; `Layout` builds it and offers cover by cell, so that a new map is one page
 * of data. Positions are in cells: 3.5 is the middle of the fourth one.
 */
export interface LayoutSpec {
  rows: string[];
  /** Height and material, and the underside of the roof where there is one. */
  floors: Record<string, { y: number; mat: string; roof?: number }>;
  /** From `lo` up to `hi` in the direction `dir`. */
  slopes?: Record<string, { lo: number; hi: number; dir: RampDir; mat: string; roof?: number }>;
  /** Openings `h` high in a wall that is `top` high. */
  doors?: Record<string, { y: number; h: number; top: number; mat: string; floor: string }>;
  /** Several materials take turns from building to building. */
  walls: Record<string, { mats: string[]; h: number }>;
  /** Material under raised floors, seen on their edges, and of the block above a roofed cell. */
  base: string;
  roofTop: number;
  /** Material of crates, wood unless said otherwise. */
  crates?: string;
}

const BOTTOM = -160;
type Cell = readonly [number, number];

export class Layout {
  readonly brushes: Brush[] = [];
  readonly props: PropPlacement[] = [];
  private readonly pipes: NonNullable<MapDef['pipes']> = [];
  private readonly grid: GridSpec;
  private readonly spec: LayoutSpec;

  constructor(spec: LayoutSpec) {
    this.spec = spec;
    const w = spec.rows[0].length, h = spec.rows.length, cell = 128;
    this.grid = { cell, originX: -Math.floor(w / 2) * cell, originZ: -Math.floor(h / 2) * cell, rows: spec.rows };
    validateGrid(this.grid);
    const { floors, slopes = {}, doors = {}, walls } = spec, b = this.brushes;
    for (const row of spec.rows) for (const ch of row) if (!floors[ch] && !slopes[ch] && !doors[ch] && !walls[ch]) throw new Error(`unknown cell "${ch}"`);
    const ground = (rc: Rect, y: number, mat: string) => {
      if (y <= -8) b.push(rectBrush(this.grid, rc, BOTTOM, y, mat));
      else b.push(rectBrush(this.grid, rc, BOTTOM, y - 8, spec.base), rectBrush(this.grid, rc, y - 8, y, mat));
    };
    // Floors of one height and material merge, whatever letters they have.
    for (const [k, rects] of mergeCells(this.grid, (c) => { const f = floors[c] ?? (doors[c] && { y: doors[c].y, mat: doors[c].floor }); return f ? `${f.y}|${f.mat}` : null; })) {
      const [y, mat] = k.split('|');
      for (const rc of rects) ground(rc, Number(y), mat);
    }
    for (const [ch, rects] of mergeCells(this.grid, (c) => (slopes[c] ? c : null))) {
      const s = slopes[ch];
      for (const rc of rects) b.push(rectBrush(this.grid, rc, BOTTOM, s.lo, spec.base), rampBrush(this.X(rc.c0), s.lo, this.Z(rc.r0), this.X(rc.c1 + 1), s.hi, this.Z(rc.r1 + 1), s.dir, s.mat));
    }
    let n = 0;
    for (const [ch, rects] of mergeCells(this.grid, (c) => (walls[c] ? c : null))) {
      const { mats, h: top } = walls[ch];
      for (const rc of rects) b.push(rectBrush(this.grid, rc, BOTTOM, top + (mats.length > 1 ? ((n * 37) % 3) * 24 : 0), mats[n++ % mats.length]));
    }
    for (const [y, rects] of mergeCells(this.grid, (c) => { const r = floors[c]?.roof ?? slopes[c]?.roof; return r === undefined ? null : String(r); })) for (const rc of rects) b.push(rectBrush(this.grid, rc, Number(y), spec.roofTop, spec.base));
    for (const [ch, rects] of mergeCells(this.grid, (c) => (doors[c] ? c : null))) for (const rc of rects) b.push(rectBrush(this.grid, rc, doors[ch].y + doors[ch].h, doors[ch].top, doors[ch].mat));
  }

  X(c: number): number { return this.grid.originX + c * this.grid.cell; }
  Z(r: number): number { return this.grid.originZ + r * this.grid.cell; }
  /** Height of the flat floor in a cell. */
  y(c: number, r: number): number {
    const ch = this.spec.rows[Math.floor(r)]?.[Math.floor(c)], f = this.spec.floors[ch] ?? this.spec.doors?.[ch];
    if (!f) throw new Error(`no flat floor at ${c}, ${r}`);
    return f.y;
  }
  at(c: number, r: number): Vec3 { return vec3(this.X(c), this.y(c, r), this.Z(r)); }

  box(c0: number, r0: number, c1: number, r1: number, y: number, h: number, mat: string): void { this.brushes.push(boxBrush(this.X(c0), y, this.Z(r0), this.X(c1), y + h, this.Z(r1), mat)); }
  /** Crate around a point; `on` lifts it onto another one. */
  crate(c: number, r: number, size = 64, on = 0, h = size): void {
    const p = this.at(c, r), s = size / 2;
    this.brushes.push(boxBrush(p.x - s, p.y + on, p.z - s, p.x + s, p.y + on + h, p.z + s, this.spec.crates ?? 'crate'));
  }
  /** Low wall or block, standing on the floor under its middle. */
  block(c0: number, r0: number, c1: number, r1: number, h: number, mat: string): void { this.box(c0, r0, c1, r1, this.y((c0 + c1) / 2, (r0 + r1) / 2), h, mat); }
  pillar(c: number, r: number, radius: number, h: number, mat: string): void { const p = this.at(c, r); this.brushes.push(cylinderBrush(p.x, p.z, radius, p.y, p.y + h, mat)); }
  prop(model: PropModel, c: number, r: number, yaw = 0, on = 0, lying = false): void {
    const p = this.at(c, r), v: PropPlacement = { model, x: p.x, y: p.y + on, z: p.z, yaw, ...(lying ? { lying } : {}) };
    this.props.push(v);
    this.brushes.push(propBrush(v));
  }
  /**
   * Shipping container or, with `wheels`, a goods wagon. A wagon stands too low to crawl under, but feet show and
   * thin shots pass below it.
   */
  container(c0: number, r0: number, c1: number, r1: number, mat: string, wheels = false): void {
    const x0 = this.X(c0), x1 = this.X(c1), z0 = this.Z(r0), z1 = this.Z(r1), H = wheels ? 128 : 118, long = x1 - x0 > z1 - z0, lift = wheels ? 26 : 0;
    const y = this.y((c0 + c1) / 2, (r0 + r1) / 2), box = (a: number, b: number, c: number, d: number, e: number, f: number, m: string) => this.brushes.push(boxBrush(a, b, c, d, e, f, m));
    const top = y + lift + H;
    box(x0 + 1.5, y + lift + 4, z0 + 1.5, x1 - 1.5, top - 4, z1 - 1.5, mat);
    for (const x of [x0, x1 - 6]) for (const z of [z0, z1 - 6]) box(x, y + lift, z, x + 6, top, z + 6, `${mat}frame`);
    for (const yy of [y + lift, top - 5]) {
      for (const z of [z0, z1 - 5]) box(x0 + 6, yy, z, x1 - 6, yy + 5, z + 5, `${mat}frame`);
      for (const x of [x0, x1 - 5]) box(x, yy, z0 + 6, x + 5, yy + 5, z1 - 6, `${mat}frame`);
    }
    if (!wheels) return;
    // Two trucks with their wheels.
    const len = long ? x1 - x0 : z1 - z0, mid = long ? (z0 + z1) / 2 : (x0 + x1) / 2;
    for (const s of [0.18, 0.82]) {
      const a = (long ? x0 : z0) + len * s;
      if (long) box(a - 44, y, mid - 34, a + 44, y + lift + 4, mid + 34, 'steel'); else box(mid - 34, y, a - 44, mid + 34, y + lift + 4, a + 44, 'steel');
    }
  }
  /** Rails, for the eye only: nobody trips over them. */
  track(c0: number, r0: number, c1: number, r1: number): void {
    const y = this.y(c0, r0), long = c1 - c0 > r1 - r0;
    for (const o of [-28, 28]) {
      const [dx, dz] = long ? [0, o] : [o, 0];
      this.pipes.push({ points: [vec3(this.X(c0) + dx, y + 1, this.Z(r0) + dz), vec3(this.X(c1) + dx, y + 1, this.Z(r1) + dz)], r: 2.2, material: 'steel' });
    }
  }

  finish(o: {
    name: string; theme: MapDef['theme']; sunDir: Vec3; view: MapDef['view']; T: Cell[]; CT: Cell[]; yaw?: { T: number; CT: number };
    A: [number, number, number, number]; B: [number, number, number, number]; spots: Cell[];
    lanes: [number, number, number, number][]; signs: { text: string; c: number; r: number; y: number; yaw: number; arrow: 'left' | 'right' | 'up' }[]; lamps?: Lamp[];
  }): MapDef {
    const spawn = (team: 'T' | 'CT', yaw: number) => ([c, r]: Cell): SpawnPoint => ({ pos: this.at(c, r), yaw, team });
    const zone = ([c0, r0, c1, r1]: [number, number, number, number]): Zone => { const y = this.y((c0 + c1) / 2, (r0 + r1) / 2); return { min: vec3(this.X(c0), y, this.Z(r0)), max: vec3(this.X(c1), y + 128, this.Z(r1)) }; };
    return {
      name: o.name, theme: o.theme, brushes: this.brushes, props: this.props, sunDir: o.sunDir, view: o.view,
      spawns: [...o.T.map(spawn('T', o.yaw?.T ?? 0)), ...o.CT.map(spawn('CT', o.yaw?.CT ?? 180))],
      hotspots: o.spots.map(([c, r]) => this.at(c, r)),
      bombsites: { A: zone(o.A), B: zone(o.B) },
      botLanes: o.lanes.map(([c0, r0, c1, r1]): BotLane => ({ a: this.at(c0, r0), b: this.at(c1, r1), yaw: 180 })),
      signs: o.signs.map((s) => {
        const a = (s.yaw * Math.PI) / 180;
        return { text: s.text, x: this.X(s.c) + Math.sin(a), y: s.y, z: this.Z(s.r) + Math.cos(a), yaw: s.yaw, arrow: s.arrow };
      }),
      lamps: o.lamps, pipes: this.pipes,
    };
  }
}
