import * as pc from 'playcanvas';
import { createTrace, type CollisionWorld } from '@sandline/shared/physics/world.ts';
import { vec3 } from '@sandline/shared/math/vec3.ts';
import { fxAtlas, TILE } from './fx-textures.ts';
import { pinUnlit } from './lightmap.ts';
import { QuadBatch } from './quad-batch.ts';

export type WeatherKind = 'rain' | 'snow' | 'fireflies';
const SPEC = { rain: { n: 480, side: 900, high: 520, vx: 40, vy: -980, vz: 25 }, snow: { n: 620, side: 900, high: 460, vx: 34, vy: -58, vz: 18 }, fireflies: { n: 110, side: 1100, high: 200, vx: 3, vy: 0, vz: 2 } } as const;
const CELL = 32, MAX = 620;

/**
 * Rain, snow and fireflies in a box that follows the eye. A particle's place follows from the time alone, so nothing is
 * stored or created per frame. Nothing falls through roofs: the height of what covers a spot is looked up once.
 */
export class Weather {
  private kind: WeatherKind | null = null;
  private world: CollisionWorld | null = null;
  private readonly batch: QuadBatch;
  private readonly seeds = new Float32Array(MAX * 4);
  private roofs = new Map<number, number>();
  private readonly tr = createTrace();
  private readonly from = vec3();
  private readonly to = vec3();
  private readonly zero = vec3();
  private time = 0;
  /** Share of the drops that are drawn. */
  share = 1;

  constructor(app: pc.AppBase) {
    const m = new pc.StandardMaterial(), tex = fxAtlas(app.graphicsDevice);
    m.diffuse = m.specular = new pc.Color(0, 0, 0);
    m.emissive = new pc.Color(1, 1, 1);
    m.emissiveMap = tex; m.emissiveVertexColor = true; m.useLighting = false; m.useSkybox = false;
    m.opacityMap = tex; m.opacityMapChannel = 'a'; m.opacityVertexColor = true; m.opacityVertexColorChannel = 'a';
    m.blendType = pc.BLEND_NORMAL; m.depthWrite = false; m.cull = pc.CULLFACE_NONE;
    pinUnlit(m);
    m.update();
    this.batch = new QuadBatch(app, 'weather', MAX, m, 130);
    for (let i = 0; i < this.seeds.length; i++) this.seeds[i] = Math.random();
  }

  set(kind: WeatherKind | null, world: CollisionWorld): void {
    this.kind = kind; this.world = world; this.roofs.clear();
    if (!kind) { this.batch.begin(); this.batch.end(); }
  }

  private roof(x: number, z: number): number {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL), key = (i + 4096) * 8192 + j + 4096;
    let y = this.roofs.get(key);
    if (y === undefined) {
      const { from, to, zero, tr } = this;
      from.x = to.x = (i + 0.5) * CELL; from.z = to.z = (j + 0.5) * CELL; from.y = 900; to.y = -200;
      this.world!.trace(from, to, zero, zero, tr);
      this.roofs.set(key, (y = tr.endPos.y));
    }
    return y;
  }

  update(dt: number, camera: pc.Entity): void {
    if (!this.kind || !this.world) return;
    this.time += Math.min(dt, 0.1);
    const { n, side, high, vx, vy, vz } = SPEC[this.kind], t = this.time, S = this.seeds, e = camera.getPosition(), right = camera.right, up = camera.up, b = this.batch, kind = this.kind;
    const wrap = (v: number, size: number) => v - Math.floor(v / size) * size, fall = Math.hypot(vx, vy, vz);
    b.begin();
    for (let i = 0, m = n * this.share; i < m; i++) {
      const s0 = S[i * 4], s1 = S[i * 4 + 1], s2 = S[i * 4 + 2], s3 = S[i * 4 + 3], speed = 0.8 + s3 * 0.4;
      const sway = kind === 'rain' ? 0 : Math.sin(t * (0.5 + s3) + s0 * 40) * (kind === 'snow' ? 14 : 40);
      const x = e.x - side / 2 + wrap(s0 * side + vx * t + sway - e.x, side), z = e.z - side / 2 + wrap(s1 * side + vz * t + sway * 0.7 - e.z, side);
      const y = kind === 'fireflies' ? this.roof(x, z) + 20 + s2 * high * 0.6 + Math.sin(t * 0.7 + s1 * 30) * 14 : e.y - high * 0.4 + wrap(s2 * high + vy * speed * t - e.y, high);
      const dx = x - e.x, dz = z - e.z, d = Math.hypot(dx, dz);
      if (d < 26 || d > side / 2 || (kind === 'fireflies' ? y > 230 : y < this.roof(x, z))) continue;
      const far = Math.min(1, (side / 2 - d) / 120);
      if (kind === 'rain') { const k = 17 / fall, w = 0.42 / d; b.add(x, y, z, dz * w, 0, -dx * w, vx * k, vy * k, vz * k, TILE.glow, 0.5, 0.62, 0.85, 0.34 * far); }
      else if (kind === 'snow') { const r = 0.8 + s3 * 1.1; b.add(x, y, z, right.x * r, right.y * r, right.z * r, up.x * r, up.y * r, up.z * r, TILE.glow, 0.92, 0.96, 1, 0.9 * far); }
      else { const r = 2.2, p = Math.max(0, Math.sin(t * (1 + s3) + s2 * 50)); b.add(x, y, z, right.x * r, right.y * r, right.z * r, up.x * r, up.y * r, up.z * r, TILE.glow, 1.5, 1.7, 0.5, p * far); }
    }
    b.end();
  }
}
