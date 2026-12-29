import * as pc from 'playcanvas';
import { METALS } from '@sandline/shared/physics/brush.ts';
import { SMOKE_RADIUS, SMOKE_TIME } from '@sandline/shared/game/sim.ts';
import { SHEET, TILE, fxAtlas, fxMaterial } from './fx-textures.ts';
import { QuadBatch } from './quad-batch.ts';

interface P3 { x: number; y: number; z: number }
type RGB = readonly [number, number, number];

const DUST: Record<string, RGB> = {
  ground: [0.5, 0.4, 0.27], sand: [0.55, 0.45, 0.3], plaster: [0.68, 0.6, 0.48], clay: [0.6, 0.45, 0.32], stonewall: [0.5, 0.46, 0.4], sandstone: [0.56, 0.45, 0.32],
  paving: [0.45, 0.33, 0.26], wood: [0.35, 0.24, 0.14], crate: [0.42, 0.3, 0.18], door: [0.35, 0.24, 0.14], doorpaint: [0.3, 0.32, 0.3], metal: [0.32, 0.32, 0.34], concrete: [0.46, 0.46, 0.44], cwall: [0.5, 0.49, 0.46], cfloor: [0.44, 0.43, 0.41], asphalt: [0.26, 0.26, 0.25], brick: [0.46, 0.26, 0.2], whitebrick: [0.56, 0.53, 0.48], knife: [0.5, 0.45, 0.4],
  street: [0.24, 0.25, 0.28], slab: [0.32, 0.33, 0.36], tile: [0.32, 0.38, 0.42], darkwall: [0.3, 0.3, 0.33], ruin: [0.5, 0.49, 0.42], glyph: [0.52, 0.49, 0.4], idol: [0.52, 0.49, 0.4], flag: [0.5, 0.48, 0.42], jungle: [0.24, 0.24, 0.12],
  regolith: [0.5, 0.49, 0.47], snow: [0.86, 0.9, 0.95], iceroad: [0.72, 0.77, 0.82], frostbrick: [0.6, 0.45, 0.42],
};
const BLOOD: RGB = [0.16, 0.006, 0.004];

interface Particle {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  t: number; life: number; s0: number; s1: number; tile: number; r: number; g: number; b: number; a: number;
  rot: number; spin: number; grav: number; drag: number; add: boolean; streak: boolean; floor: number;
  /** Further frames after `tile`, shown one after another. */
  film: number;
}
interface Quad { d: number; x: number; y: number; z: number; c: number; n: number; tile: number; r: number; g: number; b: number; a: number }
interface Tracer { x: number; y: number; z: number; dx: number; dy: number; dz: number; len: number; at: number }
interface SmokeCloud { x: number; y: number; z: number; age: number; blobs: { x: number; y: number; z: number; s: number; r: number; k: number; tile: number }[] }

const REST: Omit<Particle, 'x' | 'y' | 'z' | 'rot'> = { vx: 0, vy: 0, vz: 0, t: 0, life: 0.5, s0: 4, s1: 8, tile: TILE.puff, r: 1, g: 1, b: 1, a: 1, spin: 0, grav: 0, drag: 2, add: false, streak: false, floor: -1e9, film: 0 };
const MAX = 1400, MAX_DECALS = 320;

/** World-space combat effects, batched into three draw calls. */
export class Effects {
  /** Ground height under a point, so debris lands. Set by the game. */
  floorAt: ((x: number, y: number, z: number) => number) | null = null;
  private readonly alpha: QuadBatch;
  private readonly add: QuadBatch;
  private readonly decals: QuadBatch;
  private readonly parts: Particle[] = [];
  private readonly tracers: Tracer[] = [];
  private readonly smokes: SmokeCloud[] = [];
  private readonly marks: number[][] = [];
  private markNext = 0;
  private marksDirty = false;
  private readonly lights: { e: pc.Entity; t: number; life: number; power: number }[] = [];
  private lightNext = 0;
  private readonly blobs: number[] = [];
  private readonly camera: pc.Entity;
  /** Blended quads of this frame, drawn far to near. The records are kept and reused, so a fight makes no garbage. */
  private readonly quads: Quad[] = [];
  private readonly order: Quad[] = [];

  constructor(app: pc.AppBase, camera: pc.Entity) {
    this.camera = camera;
    const dm = new pc.StandardMaterial(), tex = fxAtlas(app.graphicsDevice);
    dm.diffuseMap = dm.opacityMap = tex;
    dm.diffuseVertexColor = dm.opacityVertexColor = true;
    dm.gloss = 0.2;
    dm.opacityMapChannel = dm.opacityVertexColorChannel = 'a';
    dm.blendType = pc.BLEND_NORMAL;
    dm.depthWrite = false;
    dm.cull = pc.CULLFACE_NONE;
    dm.depthBias = dm.slopeDepthBias = -2;
    dm.update();
    this.decals = new QuadBatch(app, 'fx-decals', MAX_DECALS, dm, 200);
    this.alpha = new QuadBatch(app, 'fx-alpha', 2600, fxMaterial(app.graphicsDevice, false), 120);
    this.add = new QuadBatch(app, 'fx-add', 600, fxMaterial(app.graphicsDevice, true), 100);
    for (let i = 0; i < 4; i++) {
      const e = new pc.Entity('fx-light');
      e.addComponent('light', { type: 'omni', color: new pc.Color(1, 0.7, 0.4), intensity: 0, range: 300, castShadows: false, affectDynamic: true, affectLightmapped: true });
      e.enabled = false;
      app.root.addChild(e);
      this.lights.push({ e, t: 0, life: 0.05, power: 1 });
    }
  }

  /** Soft round shadow under a soldier, for this frame only. It lies along the ground, `n` being the way that faces. */
  blob(x: number, y: number, z: number, n: P3): void { this.blobs.push(x + n.x, y + n.y, z + n.z, n.x, n.y, n.z); }

  clear(): void {
    for (const p of this.parts) this.spare.push(p);
    this.parts.length = this.tracers.length = this.smokes.length = this.marks.length = 0;
    this.markNext = 0;
    this.marksDirty = true;
  }

  private p(o: Partial<Particle> & P3): void {
    // Records of particles that are gone are used again, so a long burst leaves nothing to clean up.
    if (this.parts.length >= MAX) return;
    this.parts.push(Object.assign(this.spare.pop() ?? ({} as Particle), REST, { rot: Math.random() * 6.28 }, o));
  }
  private readonly spare: Particle[] = [];
  /** Share of the particles that are only decoration, 0.3 to 1. Smoke grenades always cover the same. */
  detail = 1;
  private some(n: number): number { return Math.max(1, Math.round(n * this.detail)); }

  private light(at: P3, power: number, range: number, life: number): void {
    const l = this.lights[this.lightNext++ % this.lights.length];
    l.e.enabled = true;
    l.e.setPosition(at.x, at.y, at.z);
    l.e.light!.range = range;
    l.t = 0; l.life = life; l.power = power;
  }

  /** Flat mark on a surface. */
  decal(pos: P3, n: P3, tile: number, size: number, c: RGB = [1, 1, 1], alpha = 1): void {
    const a = Math.abs(n.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    let tx = a.y * n.z - a.z * n.y, ty = a.z * n.x - a.x * n.z, tz = a.x * n.y - a.y * n.x;
    const l = Math.hypot(tx, ty, tz) || 1;
    tx /= l; ty /= l; tz /= l;
    const bx = n.y * tz - n.z * ty, by = n.z * tx - n.x * tz, bz = n.x * ty - n.y * tx;
    const r = Math.random() * 6.28, co = Math.cos(r) * size, si = Math.sin(r) * size;
    this.marks[this.markNext++ % MAX_DECALS] = [pos.x + n.x * 0.12, pos.y + n.y * 0.12, pos.z + n.z * 0.12,
      tx * co + bx * si, ty * co + by * si, tz * co + bz * si, bx * co - tx * si, by * co - ty * si, bz * co - tz * si, tile, c[0], c[1], c[2], alpha];
    this.marksDirty = true;
  }

  private readonly sunny: [number, number, number] = [1.6, 1.6, 1.5];
  private readonly shady: [number, number, number] = [0.5, 0.5, 0.5];
  /** The light of the map, so that dust and smoke are as bright as the walls around them. */
  setLight(color: readonly [number, number, number], power: number, fill: number): void {
    for (let i = 0; i < 3; i++) { this.shady[i] = 0.3 + 0.17 * fill; this.sunny[i] = this.shady[i] + color[i] * power * 0.42; }
  }

  /** `sun`: whether the sun shines on the spot. Dust in the shade is as dark as its wall. */
  impact(pos: P3, n: P3, material: string, sun = true): void {
    const base = DUST[material] ?? DUST.plaster, l = sun ? this.sunny : this.shady, c = [base[0] * l[0], base[1] * l[1], base[2] * l[2]];
    const metal = METALS.has(material), wood = material === 'wood' || material.startsWith('door') || material === 'crate', knife = material === 'knife';
    if (!knife) this.decal(pos, n, metal ? TILE.holeMetal : wood ? TILE.holeWood : TILE.hole, metal ? 1.6 : 2.1 + Math.random() * 0.9, sun ? [1, 1, 1] : [0.26, 0.26, 0.26]);
    const floor = this.floorAt?.(pos.x + n.x * 4, pos.y + n.y * 4, pos.z + n.z * 4) ?? -1e9;
    const at = { x: pos.x + n.x, y: pos.y + n.y, z: pos.z + n.z };
    const R = () => Math.random() - 0.5;
    if (!metal) {
      const [film, frames] = SHEET.dust, k = wood || knife ? 0.6 : 1;
      // A hot point, a hard jet straight out of the hole, a cloud that swells and tears, and dust running down the wall.
      this.p({ ...at, life: 0.045, s0: 2.6, s1: 4, tile: TILE.glow, r: 2.4, g: 1.7, b: 0.9, add: true });
      for (let i = 0; i < 4; i++) { const v = 330 + i * 150; this.p({ x: at.x, y: at.y, z: at.z, vx: n.x * v + R() * 90, vy: n.y * v + R() * 90, vz: n.z * v + R() * 90, life: 0.2 + i * 0.04, s0: 1.4, s1: (8 + i * 2.4) * k, tile: film, film: frames, r: c[0] * 1.12, g: c[1] * 1.12, b: c[2] * 1.12, drag: 13, rot: R() }); }
      for (let i = 0; i < this.some(3); i++) { const v = 46 + i * 50; this.p({ x: at.x + n.x * i * 2, y: at.y + n.y * i * 2, z: at.z + n.z * i * 2, vx: n.x * v + R() * 34, vy: n.y * v + R() * 26 + 10, vz: n.z * v + R() * 34, life: 0.65 + Math.random() * 0.45, s0: 5 * k, s1: (21 + i * 7) * k, tile: film, film: frames, r: c[0], g: c[1], b: c[2], a: 0.8, drag: 4.5, grav: 16, spin: R() * 0.8, rot: R() }); }
      for (let i = 0; i < this.some(9); i++) this.p({ ...at, vx: n.x * 130 + R() * 190, vy: n.y * 130 + 50 + R() * 150, vz: n.z * 130 + R() * 190, life: 0.8 + Math.random() * 0.6, s0: 0.4 + Math.random() ** 2 * 1.1, s1: 0.4, tile: wood ? TILE.spark : TILE.chip, r: c[0] * 0.75, g: c[1] * 0.75, b: c[2] * 0.75, grav: 620, drag: 0.4, spin: R() * 24, floor });
    }
    const sparks = metal ? 14 : knife ? 6 : material === 'cwall' || material === 'cfloor' || material === 'asphalt' || material === 'stonewall' || material === 'paving' ? 4 : 0;
    for (let i = 0; i < (sparks && this.some(sparks)); i++) this.p({ ...at, vx: n.x * 160 + R() * 260, vy: n.y * 160 + 50 + R() * 240, vz: n.z * 160 + R() * 260, life: 0.16 + Math.random() * 0.28, s0: 0.55, s1: 0.2, tile: TILE.spark, r: 6, g: 3.2, b: 1.1, add: true, streak: true, grav: 520, drag: 1, floor });
    if (metal) this.p({ ...at, life: 0.06, s0: 4, s1: 6, tile: SHEET.burst[0] + Math.floor(Math.random() * SHEET.burst[1]), r: 3, g: 2.6, b: 2, add: true });
    if (metal) this.p({ ...at, life: 0.08, s0: 9, s1: 11, tile: TILE.glow, r: 0.9, g: 0.5, b: 0.18, add: true });
  }

  /** `dir` is the bullet's direction: spray exits the far side. */
  blood(pos: P3, dir: P3, headshot: boolean, wall: { pos: P3; normal: P3 } | null, floorY: number): void {
    const n = this.some(headshot ? 16 : 9), R = () => Math.random() - 0.5;
    for (let i = 0; i < (headshot ? 6 : 3); i++) this.p({ ...pos, vx: dir.x * 60 + R() * 40, vy: dir.y * 60 + 14 + R() * 30, vz: dir.z * 60 + R() * 40, life: 0.32 + Math.random() * 0.25, s0: 2.5, s1: headshot ? 17 : 11, tile: SHEET.mist[0] + (i & 3), r: BLOOD[0] * 0.85, g: BLOOD[1], b: BLOOD[2], a: 0.95, drag: 5 });
    for (let i = 0; i < n; i++) this.p({ ...pos, vx: dir.x * 130 + R() * 150, vy: dir.y * 90 + 50 + R() * 130, vz: dir.z * 130 + R() * 150, life: 0.9, s0: 0.4 + Math.random() * 0.6, s1: 0.4, tile: TILE.drop, r: BLOOD[0], g: BLOOD[1], b: BLOOD[2], grav: 620, drag: 0.3, floor: floorY });
    const t = TILE.blood0 + Math.floor(Math.random() * 2);
    if (wall) this.decal(wall.pos, wall.normal, t, headshot ? 17 : 11, [0.05, 0.003, 0.002], 0.9);
    if (Math.random() < 0.6) this.decal({ x: pos.x + R() * 26, y: floorY, z: pos.z + R() * 26 }, { x: 0, y: 1, z: 0 }, t, 6 + Math.random() * 7, [0.045, 0.003, 0.002], 0.85);
  }

  pool(pos: P3): void { this.decal(pos, { x: 0, y: 1, z: 0 }, TILE.blood0, 24, [0.028, 0.001, 0.001], 0.94); }

  tracer(from: P3, to: P3): void {
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z, len = Math.hypot(dx, dy, dz);
    if (len > 90) this.tracers.push({ x: from.x, y: from.y, z: from.z, dx: dx / len, dy: dy / len, dz: dz / len, len, at: 30 });
  }

  /** Fire and smoke at a barrel. The shooter's own flash is drawn with the gun, so `flash` is off for them. */
  muzzle(at: P3, dir: P3, size: number, flash = true): void {
    const R = () => Math.random() - 0.5, pick = Math.floor(Math.random() * 4), k = 0.85 + Math.random() * 0.4;
    if (flash) {
      this.p({ x: at.x + dir.x * size * 0.3, y: at.y + dir.y * size * 0.3, z: at.z + dir.z * size * 0.3, life: 0.055, s0: size * 1.3 * k, s1: size * 1.5 * k, tile: SHEET.burst[0] + pick, r: 2, g: 1.8, b: 1.5, add: true, drag: 0 });
      this.p({ x: at.x + dir.x * size * 1.6 * k, y: at.y + dir.y * size * 1.6 * k, z: at.z + dir.z * size * 1.6 * k, vx: dir.x, vy: dir.y, vz: dir.z, life: 0.05, s0: size * 0.8 * k, s1: size * 0.9 * k, tile: SHEET.plume[0] + pick, r: 1.8, g: 1.6, b: 1.4, add: true, drag: 0, streak: true });
      this.p({ ...at, life: 0.06, s0: size * 3.4, s1: size * 3.6, tile: TILE.glow, r: 0.42, g: 0.22, b: 0.08, add: true, drag: 0 });
      // No light on the map: with several people shooting, every shaded wall and floor nearby kept flashing.
    }
    // Burning powder, then the smoke it leaves, thrown forward and stopped by the air.
    for (let i = 0; i < this.some(3); i++) { const v = 500 + Math.random() * 700; this.p({ ...at, vx: dir.x * v + R() * 260, vy: dir.y * v + R() * 260, vz: dir.z * v + R() * 260, life: 0.05 + Math.random() * 0.07, s0: 0.16, s1: 0.08, tile: TILE.spark, r: 6, g: 3, b: 1, add: true, streak: true, drag: 7 }); }
    const l = this.shady;
    for (let i = 0; i < 2; i++) this.p({ ...at, vx: dir.x * (150 + i * 110) + R() * 30, vy: dir.y * (150 + i * 110) + 8 + R() * 20, vz: dir.z * (150 + i * 110) + R() * 30, life: 0.35 + Math.random() * 0.35, s0: 1, s1: (7 + i * 4) * (0.6 + size * 0.08), tile: SHEET.smoke[0] + ((pick + i) & 3), r: l[0] * 1.15, g: l[1] * 1.12, b: l[2] * 1.08, a: 0.2, drag: 7, spin: R(), rot: R() });
  }

  /** Empty case that drops to the floor and stays a moment. `side` points to the shooter's right. */
  casing(at: P3, side: P3): void {
    const R = () => Math.random() - 0.5, floor = this.floorAt?.(at.x, at.y, at.z) ?? -1e9;
    this.p({ ...at, vx: side.x * (70 + R() * 40) + R() * 30, vy: 90 + R() * 50, vz: side.z * (70 + R() * 40) + R() * 30, life: 2.5, s0: 0.55, s1: 0.55, tile: TILE.drop, r: 0.62, g: 0.42, b: 0.14, grav: 640, drag: 0.3, spin: R() * 40, floor });
  }

  /** Thin smoke from a hot barrel. */
  barrel(at: P3): void { this.p({ ...at, vx: (Math.random() - 0.5) * 3, vy: 11, vz: (Math.random() - 0.5) * 3, life: 0.75, s0: 0.3, s1: 2.8, tile: SHEET.smoke[0] + Math.floor(Math.random() * 4), r: 0.8, g: 0.8, b: 0.82, a: 0.14, drag: 0.6, spin: 1 }); }

  explosion(pos: P3, big: boolean): void {
    const k = big ? 4.5 : 1, R = () => Math.random() - 0.5, floor = this.floorAt?.(pos.x, pos.y + 4, pos.z) ?? pos.y;
    this.light(pos, big ? 9 : 2.2, 620 * k, big ? 0.9 : 0.3);
    const [fire, frames] = SHEET.fire, l = this.shady;
    this.p({ ...pos, life: 0.1, s0: 60 * k, s1: 90 * k, tile: TILE.glow, r: 3, g: 1.9, b: 0.9, add: true });
    // The shock runs ahead of everything else.
    this.p({ x: pos.x, y: pos.y + 8, z: pos.z, life: 0.16, s0: 20 * k, s1: 170 * k, tile: TILE.ring, r: 0.8, g: 0.75, b: 0.65, a: 0.5, add: true, drag: 0 });
    for (let i = 0; i < this.some(big ? 46 : 18); i++) { const v = 0.4 + Math.random(); this.p({ x: pos.x + R() * 26 * k, y: pos.y + Math.random() * 22 * k, z: pos.z + R() * 26 * k, vx: R() * 420 * k * v, vy: (40 + Math.random() * 230 * k) * v, vz: R() * 420 * k * v, life: (0.3 + Math.random() * 0.3) * (big ? 2.4 : 1), s0: 14 * k, s1: 50 * k, tile: fire, film: frames, r: 0.62, g: 0.5, b: 0.38, a: 0.7, add: true, drag: 6, spin: R() * 2 }); }
    for (let i = 0; i < this.some(big ? 80 : 24); i++) { const d = 0.16 + Math.random() * 0.2, low = i % 3 === 0; this.p({ x: pos.x + R() * 40 * k, y: pos.y + Math.random() * (low ? 8 : 34) * k, z: pos.z + R() * 40 * k, vx: R() * (low ? 620 : 230) * k, vy: low ? 8 : 24 + Math.random() * 100 * k, vz: R() * (low ? 620 : 230) * k, life: (1.4 + Math.random() * 1.8) * (big ? 2 : 1), s0: 18 * k, s1: (low ? 52 : 70) * k, tile: SHEET.smoke[0] + (i & 3), r: d * (low ? 1.7 : 1) * (1 + l[0]), g: d * (low ? 1.45 : 0.95) * (1 + l[1]), b: d * (low ? 1.1 : 0.9) * (1 + l[2]), a: 0.75, drag: low ? 4.5 : 3, grav: low ? 0 : -16, spin: R() * 0.5, rot: R() }); }
    for (let i = 0; i < this.some(34); i++) this.p({ ...pos, vx: R() * 800, vy: Math.random() * 520, vz: R() * 800, life: 0.4 + Math.random() * 0.6, s0: 0.9, s1: 0.3, tile: TILE.spark, r: 6, g: 3, b: 1, add: true, streak: true, grav: 600, drag: 1, floor });
    for (let i = 0; i < this.some(20); i++) this.p({ ...pos, vx: R() * 480, vy: 90 + Math.random() * 330, vz: R() * 480, life: 1.6, s0: 0.8 + Math.random(), s1: 0.8, tile: TILE.chip, r: 0.2, g: 0.16, b: 0.11, grav: 640, drag: 0.3, spin: R() * 20, floor });
    this.decal({ x: pos.x, y: floor, z: pos.z }, { x: 0, y: 1, z: 0 }, TILE.scorch, 44 * k, [0.12, 0.1, 0.09], 0.95);
  }

  flashbang(pos: P3): void {
    this.light(pos, 40, 1400, 0.18);
    this.p({ ...pos, life: 0.14, s0: 90, s1: 160, tile: TILE.glow, r: 14, g: 14, b: 15, add: true });
    for (let i = 0; i < 8; i++) this.p({ ...pos, vx: (Math.random() - 0.5) * 90, vy: Math.random() * 50, vz: (Math.random() - 0.5) * 90, life: 1.6, s0: 8, s1: 34, tile: TILE.wisp, r: 0.7, g: 0.7, b: 0.7, a: 0.4 });
  }

  /** `age` > 0 when joining a match with smoke already out. */
  smoke(pos: P3, age = 0): void {
    // Fewer but larger puffs on a slow machine, which hide just as much.
    const few = 0.45 + 0.55 * this.detail, wide = 1 / Math.sqrt(few);
    const blobs = Array.from({ length: Math.round(95 * few) }, () => {
      const a = Math.random() * 6.283, u = Math.random() * 2 - 1, r = Math.cbrt(Math.random()) * SMOKE_RADIUS * 0.82, h = Math.sqrt(1 - u * u);
      return { x: Math.cos(a) * h * r, y: Math.max(-34, u * r * 0.72), z: Math.sin(a) * h * r, s: (46 + Math.random() * 26) * wide, r: (Math.random() - 0.5) * 1.2, k: 0.5 + Math.random() * 0.16, tile: SHEET.smoke[0] + Math.floor(Math.random() * 4) };
    });
    this.smokes.push({ x: pos.x, y: pos.y, z: pos.z, age, blobs });
  }

  /** 0..1: how deep the eye is inside smoke. */
  smokeAt(p: P3): number {
    let m = 0;
    for (const s of this.smokes) m = Math.max(m, Math.min(1, (SMOKE_RADIUS * 0.95 * grow(s.age) - Math.hypot(p.x - s.x, (p.y - s.y) * 1.25, p.z - s.z)) / 45) * fade(s.age));
    return Math.max(0, m);
  }

  private later(d: number, x: number, y: number, z: number, c: number, n: number, tile: number, r: number, g: number, b: number, a: number): void {
    const i = this.order.length, q = (this.quads[i] ??= { d: 0, x: 0, y: 0, z: 0, c: 0, n: 0, tile: 0, r: 0, g: 0, b: 0, a: 0 });
    q.d = d; q.x = x; q.y = y; q.z = z; q.c = c; q.n = n; q.tile = tile; q.r = r; q.g = g; q.b = b; q.a = a;
    this.order.push(q);
  }

  update(dt: number): void {
    const cam = this.camera, cp = cam.getPosition(), R = cam.right, U = cam.up;
    for (const l of this.lights) {
      if (!l.e.enabled) continue;
      l.t += dt;
      if (l.t > l.life) l.e.enabled = false;
      else l.e.light!.intensity = l.power * (1 - l.t / l.life);
    }
    this.alpha.begin();
    this.add.begin();
    this.order.length = 0;

    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.t += dt;
      if (p.t >= p.life) { this.spare.push(p); this.parts[i] = this.parts[this.parts.length - 1]; this.parts.pop(); continue; }
      const dr = Math.exp(-p.drag * dt);
      p.vx *= dr; p.vy = p.vy * dr - p.grav * dt; p.vz *= dr;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < p.floor + 0.3 && p.vy < 0) { p.y = p.floor + 0.3; p.vy *= -0.32; p.vx *= 0.5; p.vz *= 0.5; p.spin *= 0.3; }
      p.rot += p.spin * dt;
      const k = p.t / p.life, s = p.s0 + (p.s1 - p.s0) * (1 - (1 - k) ** 2), a = p.a * (k < 0.7 && p.grav > 100 ? 1 : (1 - k) * Math.min(1, 1.35 - k * 0.35));
      const b = p.add ? this.add : this.alpha;
      if (p.streak) {
        const v = Math.hypot(p.vx, p.vy, p.vz) || 1, len = s * 2 + v * 0.012;
        this.ribbon(b, p.x, p.y, p.z, p.vx / v, p.vy / v, p.vz / v, len, s, p.tile, p.r, p.g, p.b, a, cp);
        continue;
      }
      const c = Math.cos(p.rot) * s, n = Math.sin(p.rot) * s, tile = p.film ? p.tile + Math.min(p.film - 1, Math.floor(Math.sqrt(k) * p.film)) : p.tile;
      if (p.add) b.add(p.x, p.y, p.z, R.x * c + U.x * n, R.y * c + U.y * n, R.z * c + U.z * n, U.x * c - R.x * n, U.y * c - R.y * n, U.z * c - R.z * n, tile, p.r, p.g, p.b, a);
      else this.later((p.x - cp.x) ** 2 + (p.y - cp.y) ** 2 + (p.z - cp.z) ** 2, p.x, p.y, p.z, c, n, tile, p.r, p.g, p.b, a);
    }

    for (let i = this.smokes.length - 1; i >= 0; i--) {
      const s = this.smokes[i];
      s.age += dt;
      if (s.age > SMOKE_TIME + 1.5) { this.smokes.splice(i, 1); continue; }
      const g = grow(s.age), f = fade(s.age);
      for (const o of s.blobs) {
        const x = s.x + o.x * g, y = s.y + o.y * g + Math.sin(s.age * 0.5 + o.r) * 3, z = s.z + o.z * g, sz = o.s * (0.35 + 0.65 * g) * 1.3, r = o.r + Math.sin(s.age * 0.25 + o.x) * 0.2;
        const c = Math.cos(r) * sz, n = Math.sin(r) * sz, d = (x - cp.x) ** 2 + (y - cp.y) ** 2 + (z - cp.z) ** 2;
        // Lit from above: lower puffs are darker.
        const sh = o.k * (0.86 + 0.24 * Math.min(1, Math.max(-1, o.y / 70)));
        this.later(d, x, y, z, c, n, o.tile, sh, sh * 0.985, sh * 0.96, f * 0.97);
      }
    }
    for (let i = 0; i < this.blobs.length; i += 6) {
      const [x, y, z, nx, ny, nz] = this.blobs.slice(i, i + 6);
      this.alpha.add(x, y, z, 19, (-19 * nx) / ny, 0, 0, (-19 * nz) / ny, 19, TILE.puff, 0.03, 0.025, 0.02, 0.5);
    }
    this.blobs.length = 0;
    this.order.sort((a, b) => b.d - a.d);
    for (const q of this.order) this.alpha.add(q.x, q.y, q.z, R.x * q.c + U.x * q.n, R.y * q.c + U.y * q.n, R.z * q.c + U.z * q.n, U.x * q.c - R.x * q.n, U.y * q.c - R.y * q.n, U.z * q.c - R.z * q.n, q.tile, q.r, q.g, q.b, q.a);

    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.at += dt * 9000;
      const tail = t.at - 260, head = Math.min(t.at, t.len);
      if (tail > t.len) { this.tracers.splice(i, 1); continue; }
      const mid = (Math.max(tail, 0) + head) / 2, half = (head - Math.max(tail, 0)) / 2;
      if (half > 1) this.ribbon(this.add, t.x + t.dx * mid, t.y + t.dy * mid, t.z + t.dz * mid, t.dx, t.dy, t.dz, half, 1.3, TILE.tracer, 6, 4, 1.7, 0.9, cp);
    }
    this.alpha.end();
    this.add.end();
    if (this.marksDirty) {
      this.marksDirty = false;
      this.decals.begin();
      for (const m of this.marks) this.decals.add(...(m as [number, number, number, number, number, number, number, number, number, number, number, number, number, number]));
      this.decals.end();
    }
  }

  private ribbon(b: QuadBatch, x: number, y: number, z: number, dx: number, dy: number, dz: number, len: number, w: number, tile: number, r: number, g: number, bl: number, a: number, cp: pc.Vec3): void {
    const vx = cp.x - x, vy = cp.y - y, vz = cp.z - z;
    let sx = dy * vz - dz * vy, sy = dz * vx - dx * vz, sz = dx * vy - dy * vx;
    const l = Math.hypot(sx, sy, sz) || 1;
    sx *= w / l; sy *= w / l; sz *= w / l;
    b.add(x, y, z, dx * len, dy * len, dz * len, sx, sy, sz, tile, r, g, bl, a);
  }
}

const grow = (age: number) => 1 - Math.exp(-age * 2.6);
const fade = (age: number) => Math.min(1, Math.max(0, (SMOKE_TIME + 1.2 - age) / 2.5));
