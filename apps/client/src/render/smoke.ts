import * as pc from 'playcanvas';
import { SMOKE_RADIUS, SMOKE_TIME } from '@sandline/shared/game/sim.ts';
import type { CollisionWorld } from '@sandline/shared/physics/world.ts';
import type { LightGrid } from './light-grid.ts';

interface P3 { x: number; y: number; z: number }

/** The box of cells around a grenade: cells sideways and up, their size, and how many lie below the grenade. */
const W = 28, H = 14, CELL = 13, BELOW = 2;
const HALF = (W * CELL) / 2, TALL = H * CELL;
/** How far the smoke spreads, sideways and up. A bit more than the match counts, because the rim is torn. */
const WIDE = SMOKE_RADIUS * 1.2, HIGH = SMOKE_RADIUS * 0.94;
/** Light lost for each unit of dense smoke. */
const THICK = 0.068;
/** Each cloud is cut into this many slices, near to far. What stands between two slices is hidden by those before it. */
const SLICES = 5;

export interface SmokePlace { physics: CollisionWorld; grid: LightGrid; sunAt(x: number, y: number, z: number): boolean }

/**
 * How far each cell is from the grenade, 1 at the grenade and 0 at the rim, walking around walls and never through
 * them. Walls and what lies behind them stay 0, so smoke fills a room and flows out of its door.
 */
export function spread(world: CollisionWorld, at: P3): Float32Array {
  const n = W * W * H, solid = new Uint8Array(n), out = new Float32Array(n), x0 = at.x - HALF, y0 = at.y - BELOW * CELL, z0 = at.z - HALF;
  const lo = (v: number, o: number) => Math.max(0, Math.ceil((v - o) / CELL - 0.5)), hi = (v: number, o: number, m: number) => Math.min(m - 1, Math.floor((v - o) / CELL - 0.5));
  for (const b of world.brushes) {
    if (b.max.x < x0 || b.min.x > x0 + W * CELL || b.max.y < y0 || b.min.y > y0 + TALL || b.max.z < z0 || b.min.z > z0 + W * CELL) continue;
    // A wall thinner than a cell must still stop the smoke.
    const e = Math.max(0, (CELL + 1 - Math.min(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z)) / 2);
    for (let j = lo(b.min.y - e, y0); j <= hi(b.max.y + e, y0, H); j++) for (let k = lo(b.min.z - e, z0); k <= hi(b.max.z + e, z0, W); k++) for (let i = lo(b.min.x - e, x0); i <= hi(b.max.x + e, x0, W); i++) {
      const x = x0 + (i + 0.5) * CELL, y = y0 + (j + 0.5) * CELL, z = z0 + (k + 0.5) * CELL;
      if (b.planes.every((p) => p.n.x * x + p.n.y * y + p.n.z * z <= p.d + e)) solid[(j * W + k) * W + i] = 1;
    }
  }
  const steps = new Int16Array(n).fill(-1), queue = new Int32Array(n);
  let q = 0, end = 0;
  // The grenade lies on the floor, often in the lowest free cell or against a wall: start in the first free one around it.
  for (const j of [BELOW, BELOW + 1, BELOW + 2]) for (const [a, b] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
    const c = (j * W + W / 2 + b) * W + W / 2 + a;
    if (!end && !solid[c]) { steps[c] = 0; queue[end++] = c; }
  }
  while (q < end) {
    const c = queue[q++], i = c % W, k = Math.floor(c / W) % W, j = Math.floor(c / (W * W)), s = steps[c] + 1;
    const go = (ok: boolean, d: number) => { if (ok && !solid[d] && steps[d] < 0) { steps[d] = s; queue[end++] = d; } };
    go(i > 0, c - 1); go(i < W - 1, c + 1); go(k > 0, c - W); go(k < W - 1, c + W); go(j > 0, c - W * W); go(j < H - 1, c + W * W);
    const dx = (i + 0.5) * CELL - HALF, dz = (k + 0.5) * CELL - HALF, dy = (j + 0.5 - BELOW) * CELL;
    // Steps go along the axes only, which makes the way across the open up to 1.7 times too long.
    out[c] = Math.max(0, 1 - Math.max(Math.hypot(dx / WIDE, dy / HIGH, dz / WIDE), (steps[c] * CELL) / 1.65 / WIDE));
  }
  return out;
}

/** Red: where the smoke is. Green: how much sun arrives there, past walls and through the smoke itself. Blue: the same for the sky above. */
function lightUp(cells: Float32Array, { grid, sunAt }: SmokePlace, x0: number, y0: number, z0: number): Uint8Array {
  const px = new Uint8Array(W * W * H * 4), S = grid.sunDir, at = (i: number, j: number, k: number) => (i < 0 || k < 0 || j < 0 || i >= W || k >= W || j >= H ? 0 : cells[(j * W + k) * W + i]);
  // Whether walls keep the sun out is looked up every four cells, with a soft change in between.
  const B = 4, nx = W / B + 1, ny = Math.ceil(H / B) + 1, seen = new Float32Array(nx * nx * ny);
  for (let b = 0; b < ny; b++) for (let c = 0; c < nx; c++) for (let a = 0; a < nx; a++) seen[(b * nx + c) * nx + a] = sunAt(x0 + a * B * CELL, y0 + (b * B + 1) * CELL, z0 + c * B * CELL) ? 1 : 0;
  for (let j = 0; j < H; j++) for (let k = 0; k < W; k++) for (let i = 0; i < W; i++) {
    const n = (j * W + k) * W + i, a = Math.floor(i / B), b = Math.floor(j / B), c = Math.floor(k / B), u = i / B - a, v = j / B - b, w = k / B - c;
    let sun = 0, thick = 0, up = 0;
    for (let q = 0; q < 8; q++) sun += seen[((b + ((q >> 1) & 1)) * nx + c + (q >> 2)) * nx + a + (q & 1)] * (q & 1 ? u : 1 - u) * (q & 2 ? v : 1 - v) * (q & 4 ? w : 1 - w);
    for (let d = 1.5; d < 7; d += 1.5) { thick += Math.min(1, 3 * at(Math.round(i + S[0] * d), Math.round(j + S[1] * d), Math.round(k + S[2] * d))); up += Math.min(1, 3 * at(i, j + Math.round(d), k)); }
    px[n * 4] = Math.min(255, cells[n] * 255);
    px[n * 4 + 1] = 255 * sun * Math.exp(-thick * 0.42);
    px[n * 4 + 2] = 255 * Math.exp(-up * 0.2);
    px[n * 4 + 3] = 255;
  }
  return px;
}

interface Cloud { at: P3; age: number; cells: Float32Array; tex: pc.Texture; e: pc.Entity; mi: pc.MeshInstance; wind: Float32Array; state: Float32Array; o: Float32Array; x: Float32Array; y: Float32Array; cut: Float32Array }

/**
 * Smoke grenades as real volumes: a box of cells holds how much smoke is where and how much sun gets there, and the
 * shader adds up what lies along each line of sight. Everybody computes the same cloud from the same place.
 */
export class Smokes {
  private readonly clouds: Cloud[] = [];
  private readonly app: pc.AppBase;
  private readonly camera: pc.Entity;
  private readonly mesh: pc.Mesh;
  /** The full look, and one that adds up half as many places along each line of sight. */
  private readonly mats: pc.ShaderMaterial[];
  /** Which of them. A small graphics card chokes on a cloud that fills the picture. */
  private cheap = 0;
  /** Where the smoke goes. Set by the game with each map. */
  place: SmokePlace | null = null;

  constructor(app: pc.AppBase, camera: pc.Entity) {
    this.app = app;
    this.camera = camera;
    const pos: number[] = [], idx: number[] = [];
    // Far slices first.
    for (let s = SLICES - 1; s >= 0; s--) { const n = pos.length / 3; pos.push(0, 0, s, 1, 0, s, 1, 1, s, 0, 1, s); idx.push(n, n + 1, n + 2, n, n + 2, n + 3); }
    this.mesh = new pc.Mesh(app.graphicsDevice);
    this.mesh.setPositions(pos);
    this.mesh.setIndices(idx);
    this.mesh.update(pc.PRIMITIVE_TRIANGLES);
    this.mesh.aabb = new pc.BoundingBox(new pc.Vec3(), new pc.Vec3(HALF, TALL / 2, HALF));
    // Otherwise it would go away together with the first cloud.
    this.mesh.incRefCount();
    this.mats = [4, 2].map((steps) => {
      const set = (code: string) => code.replace('STEPS_HERE', String(steps));
      const m = new pc.ShaderMaterial({ uniqueName: `smoke${steps}`, attributes: { aPosition: pc.SEMANTIC_POSITION }, vertexGLSL: VS_GLSL, fragmentGLSL: set(FS_GLSL), vertexWGSL: VS_WGSL, fragmentWGSL: set(FS_WGSL) });
      m.blendType = pc.BLEND_NORMAL;
      m.depthWrite = false;
      m.cull = pc.CULLFACE_NONE;
      m.setParameter('uPuffs', puffs(app.graphicsDevice));
      m.update();
      return m;
    });
  }

  /** Set behind the loading screen, before the effects are prepared. */
  set lite(on: boolean) { this.cheap = on ? 1 : 0; for (const c of this.clouds) c.mi.material = this.mats[this.cheap]; }

  get any(): boolean { return this.clouds.length > 0; }

  /** `age` > 0 when joining a match with smoke already out. */
  add(at: P3, age = 0): void {
    const w = this.place;
    if (!w) return;
    const cells = spread(w.physics, at), device = this.app.graphicsDevice, x0 = at.x - HALF, y0 = at.y - BELOW * CELL, z0 = at.z - HALF;
    const tex = new pc.Texture(device, {
      name: 'smoke-cells', width: W, height: W, depth: H, volume: true, format: pc.PIXELFORMAT_RGBA8, mipmaps: false, minFilter: pc.FILTER_LINEAR, magFilter: pc.FILTER_LINEAR,
      addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE, addressW: pc.ADDRESS_CLAMP_TO_EDGE, levels: [lightUp(cells, w, x0, y0, z0)],
    });
    const mi = new pc.MeshInstance(this.mesh, this.mats[this.cheap]), e = new pc.Entity('smoke');
    e.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false });
    e.setPosition(at.x, y0 + TALL / 2, at.z);
    mi.drawBucket = 125;
    const amb = new Float32Array(12), c: Cloud = { at: { x: at.x, y: at.y, z: at.z }, age, cells, tex, e, mi, wind: new Float32Array(3), state: new Float32Array(3), o: new Float32Array(3), x: new Float32Array(3), y: new Float32Array(3), cut: new Float32Array(2) };
    const known = w.grid.sample(at.x, at.y + 60, at.z, amb), sky = known ? [amb[3], amb[7], amb[11]] : [0.5, 0.5, 0.5];
    // Smoke is nearly white, but takes its colour from the light.
    mi.setParameter('uSky', new Float32Array(sky.map((v) => Math.max(0.05, v * 0.66))));
    mi.setParameter('uSun', new Float32Array([...w.grid.sun].map((v) => v * 0.2)));
    mi.setParameter('uFrom', new Float32Array([x0, y0, z0]));
    mi.setParameter('uSize', new Float32Array([W * CELL, TALL, W * CELL]));
    mi.setParameter('uCells', tex);
    mi.setParameter('uWind', c.wind); mi.setParameter('uState', c.state); mi.setParameter('uRayO', c.o); mi.setParameter('uRayX', c.x); mi.setParameter('uRayY', c.y); mi.setParameter('uCut', c.cut);
    this.app.root.addChild(e);
    this.clouds.push(c);
    this.aim(c);
  }

  /** Where smoke stands now, and for how long it has: what `add` takes. */
  list(): { at: P3; age: number }[] { return this.clouds.map((c) => ({ at: { ...c.at }, age: c.age })); }

  clear(): void { for (const c of this.clouds) this.drop(c); this.clouds.length = 0; }
  private drop(c: Cloud): void { c.e.destroy(); c.tex.destroy(); }

  /** 0 to 1: how thick the smoke is at a point. */
  thickness(p: P3): number {
    let m = 0;
    for (const c of this.clouds) {
      const i = Math.floor((p.x - c.at.x + HALF) / CELL), j = Math.floor((p.y - c.at.y) / CELL) + BELOW, k = Math.floor((p.z - c.at.z + HALF) / CELL);
      if (i < 0 || j < 0 || k < 0 || i >= W || j >= H || k >= W) continue;
      m = Math.max(m, Math.min(1, Math.max(0, (c.cells[(j * W + k) * W + i] - c.state[0]) * 4)) * c.state[1]);
    }
    return m;
  }

  /** Share of the light that gets from one point to another, for sparks and flashes behind smoke. */
  through(a: P3, b: P3): number {
    const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), n = Math.ceil(d / 26);
    let near = false;
    for (const c of this.clouds) {
      const t = Math.max(0, Math.min(1, ((c.at.x - a.x) * (b.x - a.x) + (c.at.z - a.z) * (b.z - a.z)) / (d * d || 1)));
      if (Math.hypot(a.x + (b.x - a.x) * t - c.at.x, a.z + (b.z - a.z) * t - c.at.z) < HALF * 1.42) near = true;
    }
    if (!near) return 1;
    let sum = 0;
    const p = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < n && sum < 90; i++) { const t = (i + 0.5) / n; p.x = a.x + (b.x - a.x) * t; p.y = a.y + (b.y - a.y) * t; p.z = a.z + (b.z - a.z) * t; sum += (this.thickness(p) * d) / n; }
    return Math.exp(-sum * THICK);
  }

  update(dt: number): void {
    for (let i = this.clouds.length - 1; i >= 0; i--) {
      const c = this.clouds[i];
      c.age += dt;
      if (c.age > SMOKE_TIME + 1.5) { this.drop(c); this.clouds.splice(i, 1); continue; }
      this.aim(c);
    }
  }

  /** The part of the screen that the cloud covers, as lines of sight, and the distances between which it lies. */
  private aim(c: Cloud): void {
    const cam = this.camera, e = cam.getPosition(), F = cam.forward, R = cam.right, U = cam.up, P = cam.camera!.projectionMatrix.data, tx = 1 / P[0], ty = 1 / P[5];
    const grown = 1 - Math.exp(-c.age * 2.4), left = Math.min(1, Math.max(0, (SMOKE_TIME + 1.2 - c.age) / 2.6));
    c.state[0] = (1 - grown) * 0.95 + (1 - left) * 0.5; c.state[1] = left; c.state[2] = THICK;
    c.wind[0] = c.age * 0.011; c.wind[1] = -c.age * 0.018 - grown * 0.35; c.wind[2] = c.age * 0.006;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, near = Infinity, far = -Infinity;
    for (let i = 0; i < 16; i++) {
      const a = ((i >> 1) * Math.PI) / 4, x = c.at.x + Math.cos(a) * WIDE * 1.06 - e.x, z = c.at.z + Math.sin(a) * WIDE * 1.06 - e.z, y = c.at.y + (i & 1 ? HIGH * 1.02 : -BELOW * CELL) - e.y;
      const d = x * F.x + y * F.y + z * F.z;
      near = Math.min(near, d); far = Math.max(far, d);
      if (d < 4) { x0 = -9; x1 = 9; y0 = -9; y1 = 9; continue; }
      const u = (x * R.x + y * R.y + z * R.z) / d, v = (x * U.x + y * U.y + z * U.z) / d;
      x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
    }
    x0 = Math.max(x0, -tx); x1 = Math.min(x1, tx); y0 = Math.max(y0, -ty); y1 = Math.min(y1, ty);
    c.e.enabled = far > 4 && x1 > x0 && y1 > y0;
    near = Math.max(near, 2);
    c.cut[0] = near; c.cut[1] = (far - near) / SLICES;
    c.o[0] = F.x + R.x * x0 + U.x * y0; c.o[1] = F.y + R.y * x0 + U.y * y0; c.o[2] = F.z + R.z * x0 + U.z * y0;
    c.x[0] = R.x * (x1 - x0); c.x[1] = R.y * (x1 - x0); c.x[2] = R.z * (x1 - x0);
    c.y[0] = U.x * (y1 - y0); c.y[1] = U.y * (y1 - y0); c.y[2] = U.z * (y1 - y0);
  }
}

const NOISE = 48;
let made: pc.Texture | null = null;
/** Billows that repeat in all three directions. Red: thickness. Green: how much light from above reaches it. */
function puffs(device: pc.GraphicsDevice): pc.Texture {
  if (made?.device) return made;
  const N = NOISE, v = new Float32Array(N * N * N);
  let seed = 5;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const [cells, amp] of [[4, 0.62], [8, 0.33], [16, 0.05]] as const) {
    // Round lumps: the distance to the nearest of many scattered points.
    const pts = Float32Array.from({ length: cells ** 3 * 3 }, rnd), k = cells / N;
    for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = x * k, fy = y * k, fz = z * k, ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
      let best = 9;
      for (let c = -1; c < 2; c++) for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) {
        const o = (((((iz + c + cells) % cells) * cells + ((iy + b + cells) % cells)) * cells) + ((ix + a + cells) % cells)) * 3;
        const dx = ix + a + pts[o] - fx, dy = iy + b + pts[o + 1] - fy, dz = iz + c + pts[o + 2] - fz, d = dx * dx + dy * dy + dz * dz;
        if (d < best) best = d;
      }
      v[(z * N + y) * N + x] += amp * Math.max(0, 1 - Math.sqrt(best));
    }
  }
  let lo = 9, hi = -9;
  for (const q of v) { lo = Math.min(lo, q); hi = Math.max(hi, q); }
  const px = new Uint8Array(N * N * N * 4);
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (z * N + y) * N + x, up = (d: number) => v[(z * N + ((y + d) % N)) * N + x], n = (v[i] - lo) / (hi - lo), lit = 0.5 + ((v[i] - (up(2) + up(5)) / 2) / (hi - lo)) * 2.4;
    px[i * 4] = n * 255; px[i * 4 + 1] = Math.max(0, Math.min(255, lit * 255)); px[i * 4 + 3] = 255;
  }
  const R = pc.ADDRESS_REPEAT;
  return (made = new pc.Texture(device, { name: 'smoke-puffs', width: N, height: N, depth: N, volume: true, format: pc.PIXELFORMAT_RGBA8, mipmaps: false, minFilter: pc.FILTER_LINEAR, magFilter: pc.FILTER_LINEAR, addressU: R, addressV: R, addressW: R, levels: [px] }));
}

const VS_GLSL = `
attribute vec3 aPosition;
uniform mat4 matrix_viewProjection;
uniform vec3 view_position;
uniform vec3 uRayO;
uniform vec3 uRayX;
uniform vec3 uRayY;
uniform vec2 uCut;
varying vec3 vRay;
varying float vNear;
void main(void) {
	vRay = uRayO + uRayX * aPosition.x + uRayY * aPosition.y;
	vNear = uCut.x + uCut.y * aPosition.z;
	gl_Position = matrix_viewProjection * vec4(view_position + vRay * vNear, 1.0);
}
`;
const FS_GLSL = `
#include "gammaPS"
#include "tonemappingPS"
#include "fogPS"
uniform highp sampler3D uCells;
uniform highp sampler3D uPuffs;
uniform vec3 view_position;
uniform vec3 uFrom;
uniform vec3 uSize;
uniform vec3 uSky;
uniform vec3 uSun;
uniform vec3 uWind;
uniform vec3 uState;
uniform vec2 uCut;
varying vec3 vRay;
varying float vNear;
const int STEPS = STEPS_HERE;
void main(void) {
	vec3 a = (view_position - uFrom) / uSize, b = vRay / uSize;
	vec3 t0 = -a / b, t1 = (1.0 - a) / b, lo = min(t0, t1), hi = max(t0, t1);
	float from = max(max(lo.x, lo.y), max(lo.z, vNear)), to = min(min(hi.x, hi.y), min(hi.z, vNear + uCut.y));
	if (to <= from) discard;
	float len = (to - from) / float(STEPS), way = len * length(vRay) * uState.z * uState.y;
	float t = from + len * (0.35 + 0.3 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))));
	float left = 1.0;
	vec3 sum = vec3(0.0);
	for (int i = 0; i < STEPS; i++) {
		vec3 q = a + b * t;
		vec4 cell = textureLod(uCells, q.xzy, 0.0);
		if (cell.r > 0.004) {
			vec4 puff = textureLod(uPuffs, q * uSize * 0.0046 + uWind, 0.0);
			float d = clamp((cell.r - uState.x + (puff.r - 0.55) * 0.7) * 4.0, 0.0, 1.0);
			float keep = exp(-d * way);
			vec3 light = uSky * (0.36 + 0.64 * cell.b) * (0.55 + 0.9 * puff.g) + uSun * cell.g * (0.1 + 1.8 * puff.g);
			sum += light * left * (1.0 - keep);
			left *= keep;
		}
		t += len;
	}
	float alpha = 1.0 - left;
	if (alpha < 0.004) discard;
	gl_FragColor = vec4(gammaCorrectOutput(toneMap(addFog(sum / alpha))), alpha);
}
`;
const VS_WGSL = `
attribute aPosition: vec3f;
uniform matrix_viewProjection: mat4x4f;
uniform view_position: vec3f;
uniform uRayO: vec3f;
uniform uRayX: vec3f;
uniform uRayY: vec3f;
uniform uCut: vec2f;
varying vRay: vec3f;
varying vNear: f32;
@vertex
fn vertexMain(input: VertexInput) -> VertexOutput {
	var output: VertexOutput;
	let ray = uniform.uRayO + uniform.uRayX * input.aPosition.x + uniform.uRayY * input.aPosition.y;
	let near = uniform.uCut.x + uniform.uCut.y * input.aPosition.z;
	output.vRay = ray;
	output.vNear = near;
	output.position = uniform.matrix_viewProjection * vec4f(uniform.view_position + ray * near, 1.0);
	return output;
}
`;
const FS_WGSL = `
#include "gammaPS"
#include "tonemappingPS"
#include "fogPS"
var uCells: texture_3d<f32>;
var uCellsSampler: sampler;
var uPuffs: texture_3d<f32>;
var uPuffsSampler: sampler;
uniform view_position: vec3f;
uniform uFrom: vec3f;
uniform uSize: vec3f;
uniform uSky: vec3f;
uniform uSun: vec3f;
uniform uWind: vec3f;
uniform uState: vec3f;
uniform uCut: vec2f;
varying vRay: vec3f;
varying vNear: f32;
const STEPS: i32 = STEPS_HERE;
@fragment
fn fragmentMain(input: FragmentInput) -> FragmentOutput {
	var output: FragmentOutput;
	let a = (uniform.view_position - uniform.uFrom) / uniform.uSize;
	let b = input.vRay / uniform.uSize;
	let t0 = -a / b;
	let t1 = (vec3f(1.0) - a) / b;
	let lo = min(t0, t1);
	let hi = max(t0, t1);
	let start = max(max(lo.x, lo.y), max(lo.z, input.vNear));
	let stop = min(min(hi.x, hi.y), min(hi.z, input.vNear + uniform.uCut.y));
	if (stop <= start) { discard; return output; }
	let len = (stop - start) / f32(STEPS);
	let way = len * length(input.vRay) * uniform.uState.z * uniform.uState.y;
	var t = start + len * (0.35 + 0.3 * fract(52.9829189 * fract(dot(input.position.xy, vec2f(0.06711056, 0.00583715)))));
	var left = 1.0;
	var sum = vec3f(0.0);
	for (var i = 0; i < STEPS; i++) {
		let q = a + b * t;
		let cell = textureSampleLevel(uCells, uCellsSampler, q.xzy, 0.0);
		if (cell.r > 0.004) {
			let puff = textureSampleLevel(uPuffs, uPuffsSampler, q * uniform.uSize * 0.0046 + uniform.uWind, 0.0);
			let d = clamp((cell.r - uniform.uState.x + (puff.r - 0.55) * 0.7) * 4.0, 0.0, 1.0);
			let keep = exp(-d * way);
			let light = uniform.uSky * (0.36 + 0.64 * cell.b) * (0.55 + 0.9 * puff.g) + uniform.uSun * cell.g * (0.1 + 1.8 * puff.g);
			sum = sum + light * left * (1.0 - keep);
			left = left * keep;
		}
		t = t + len;
	}
	let alpha = 1.0 - left;
	if (alpha < 0.004) { discard; return output; }
	output.color = vec4f(gammaCorrectOutput(toneMap(addFog(sum / alpha))), alpha);
	return output;
}
`;
