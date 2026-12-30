import * as pc from 'playcanvas';
import type { Vec3 } from '@sandline/shared/math/vec3.ts';
import { MASK_BAKED } from './lightmap.ts';

/** Distance between two points of the grid, sideways and up. */
export const GRID_STEP = 64, GRID_RISE = 48;
/** Bytes for each point: colour, then for each of the three axes how much more light comes from its positive side. */
export const GRID_BYTES = 12;
const HEAD = 32;

export interface GridSize { x: number; y: number; z: number; nx: number; ny: number; nz: number }

/** Baked file: a header, then the points along x, then z, then y. */
export function packGrid(key: number, g: GridSize, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEAD + data.length), h = new DataView(out.buffer);
  h.setUint32(0, key, true);
  [g.nx, g.ny, g.nz].forEach((v, i) => h.setUint32(4 + i * 4, v, true));
  [g.x, g.y, g.z].forEach((v, i) => h.setFloat32(16 + i * 4, v, true));
  out.set(data, HEAD);
  return out;
}

/** The light on something that moves. The same three lists are handed to all its meshes and changed in place. */
export class Lit {
  readonly r = new Float32Array(4);
  readonly g = new Float32Array(4);
  readonly b = new Float32Array(4);
  /** What arrives of the sun. */
  readonly sun = new Float32Array(3);
  private readonly to = new Float32Array(12);
  private fresh = true;
  private readonly bound = new WeakSet<pc.MeshInstance>();

  constructor() { this.even(0.5); }

  /** The same light from all sides, a little more from above. */
  even(v: number): void { for (const c of [this.r, this.g, this.b]) { c[0] = c[2] = 0; c[1] = v * 0.35; c[3] = v; } }

  /** Hand the light to every mesh below `root` that does not have it yet. */
  bind(root: pc.Entity): void {
    for (const r of root.findComponents('render') as pc.RenderComponent[]) for (const mi of r.meshInstances) {
      if (this.bound.has(mi)) continue;
      this.bound.add(mi);
      mi.setParameter('uShR', this.r); mi.setParameter('uShG', this.g); mi.setParameter('uShB', this.b); mi.setParameter('uSunCol', this.sun);
      // The sun is part of this light, so the one of the scene must not be added. Lamps and explosions still are.
      mi.mask = MASK_BAKED;
    }
  }

  /** Move towards the light at a place. `k` is the share of the way, 1 for at once. `least`: how dark it may get. */
  follow(grid: LightGrid, x: number, y: number, z: number, sun: boolean, k: number, least = 0): void {
    if (this.fresh) { this.fresh = false; k = 1; }
    const t = this.to;
    for (let i = 0; i < 3; i++) this.sun[i] += ((sun ? grid.sun[i] : 0) - this.sun[i]) * k;
    if (!grid.sample(x, y, z, t)) { this.even(0.5); return; }
    const all = 0.3 * t[3] + 0.5 * t[7] + 0.2 * t[11] + 1e-3;
    if (all < least) for (let i = 0; i < 12; i++) t[i] *= least / all;
    for (let i = 0; i < 4; i++) { this.r[i] += (t[i] - this.r[i]) * k; this.g[i] += (t[4 + i] - this.g[i]) * k; this.b[i] += (t[8 + i] - this.b[i]) * k; }
  }
  /** Jump on the next `follow`. */
  reset(): void { this.fresh = true; }
}

/** Light from the sky, lamps and walls at points all over the map, baked by tools/bake-light.ts. */
export class LightGrid {
  /** Colour of the sun, as strong as it is. */
  readonly sun: Float32Array;
  readonly sunDir: Float32Array;
  /** For each point: red (x, y, z, all round), green, blue. */
  private v = new Float32Array(0);
  private g: GridSize = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };

  /** Without data only the sun is known. */
  constructor(dir: Vec3, color: readonly [number, number, number], power: number) {
    const l = Math.hypot(dir.x, dir.y, dir.z);
    this.sunDir = new Float32Array([dir.x / l, dir.y / l, dir.z / l]);
    this.sun = new Float32Array(color.map((c) => Math.pow(c, 2.2) * power));
  }

  fill(g: GridSize, data: Uint8Array): void {
    this.g = g;
    const n = g.nx * g.ny * g.nz;
    this.v = new Float32Array(n * 12);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) {
      const s = data[i * GRID_BYTES + c] / 255, all = s * s * 2, o = i * 12 + c * 4;
      this.v[o + 3] = all;
      for (let a = 0; a < 3; a++) this.v[o + a] = ((data[i * GRID_BYTES + 3 + a * 3 + c] - 128) / 127) * all * 2;
    }
  }

  async load(url: string, key: number): Promise<void> {
    try {
      const res = await fetch(url);
      if (!res.ok || !res.body) return;
      const raw = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(), h = new DataView(raw);
      if (h.getUint32(0, true) !== key) { console.warn('[light] the light for moving things belongs to another version of the map. Run: npm run bake'); return; }
      const [nx, ny, nz] = [4, 8, 12].map((i) => h.getUint32(i, true)), [x, y, z] = [16, 20, 24].map((i) => h.getFloat32(i, true));
      this.fill({ x, y, z, nx, ny, nz }, new Uint8Array(raw, HEAD));
    } catch (e) { console.warn('[light] no light for moving things', e); }
  }

  /** Blend of the eight points around a place. False where nothing is known. */
  sample(x: number, y: number, z: number, out: Float32Array): boolean {
    if (!this.g.nx) return false;
    const { g, v } = this, cl = (q: number, n: number) => Math.max(0, Math.min(n - 1.001, q));
    const fx = cl((x - g.x) / GRID_STEP, g.nx), fy = cl((y - g.y) / GRID_RISE, g.ny), fz = cl((z - g.z) / GRID_STEP, g.nz);
    const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz), u = fx - i, w = fy - j, t = fz - k;
    out.fill(0);
    let sum = 0;
    for (let c = 0; c < 8; c++) {
      const a = c & 1, b = (c >> 1) & 1, d = c >> 2, o = (Math.min(g.ny - 1, j + b) * g.nz * g.nx + Math.min(g.nz - 1, k + d) * g.nx + Math.min(g.nx - 1, i + a)) * 12;
      if (!v[o + 3] && !v[o + 7]) continue;
      const p = (a ? u : 1 - u) * (b ? w : 1 - w) * (d ? t : 1 - t) + 1e-6;
      sum += p;
      for (let q = 0; q < 12; q++) out[q] += v[o + q] * p;
    }
    if (!sum) return false;
    for (let q = 0; q < 12; q++) out[q] /= sum;
    return true;
  }
}

const DECL_GLSL = `
#ifndef GRID_LIGHT
#define GRID_LIGHT
uniform vec4 uShR;
uniform vec4 uShG;
uniform vec4 uShB;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
#endif
`;
const DECL_WGSL = `
#ifndef GRID_LIGHT
#define GRID_LIGHT
uniform uShR: vec4f;
uniform uShG: vec4f;
uniform uShB: vec4f;
uniform uSunDir: vec3f;
uniform uSunCol: vec3f;
#endif
`;
// The sun is worked out here too: one light less for the engine to loop over, and it fades instead of switching.
const AMBIENT_GLSL = `${DECL_GLSL}
void addAmbient(vec3 worldNormal) {
	vec4 n = vec4(worldNormal, 1.0);
	vec3 sun = uSunCol * max(dot(worldNormal, uSunDir), 0.0);
	dDiffuseLight += max(vec3(dot(uShR, n), dot(uShG, n), dot(uShB, n)), vec3(0.03)) + sun;
	#ifdef LIT_SPECULAR
		float power = exp2(1.0 + litArgs_gloss * 9.0);
		dSpecularLight += sun * litArgs_specularity * (power + 2.0) * 0.125 * pow(max(dot(worldNormal, normalize(uSunDir + dViewDirW)), 0.0), power);
	#endif
}
`;
const AMBIENT_WGSL = `${DECL_WGSL}
fn addAmbient(worldNormal: vec3f) {
	let n = vec4f(worldNormal, 1.0);
	let sun = uniform.uSunCol * max(dot(worldNormal, uniform.uSunDir), 0.0);
	dDiffuseLight = dDiffuseLight + max(vec3f(dot(uniform.uShR, n), dot(uniform.uShG, n), dot(uniform.uShB, n)), vec3f(0.03)) + sun;
	#ifdef LIT_SPECULAR
		let power = exp2(1.0 + litArgs_gloss * 9.0);
		dSpecularLight = dSpecularLight + sun * litArgs_specularity * (power + 2.0) * 0.125 * pow(max(dot(worldNormal, normalize(uniform.uSunDir + dViewDirW)), 0.0), power);
	#endif
}
`;

// The sky must not shine on a gun inside a house, nor paint its steel blue: the picture of the sky only gives the
// pattern of a reflection, its colour and strength come from the light around.
const LOCAL_GLSL = `${DECL_GLSL}
vec3 localMirror(vec3 sky, vec3 dir) {
	vec4 n = vec4(dir * 0.6, 1.0);
	vec3 near = max(vec3(dot(uShR, n), dot(uShG, n), dot(uShB, n)), vec3(0.02));
	near = mix(near, vec3(dot(near, vec3(0.3, 0.5, 0.2))), 0.7);
	return mix(sky, vec3(dot(sky, vec3(0.3, 0.5, 0.2))), 0.85) * min(near * 1.6, vec3(1.3));
}
`;
const LOCAL_WGSL = `${DECL_WGSL}
fn localMirror(sky: vec3f, dir: vec3f) -> vec3f {
	let n = vec4f(dir * 0.6, 1.0);
	let near = max(vec3f(dot(uniform.uShR, n), dot(uniform.uShG, n), dot(uniform.uShB, n)), vec3f(0.02));
	let plain = mix(near, vec3f(dot(near, vec3f(0.3, 0.5, 0.2))), 0.7);
	return mix(sky, vec3f(dot(sky, vec3f(0.3, 0.5, 0.2))), 0.85) * min(plain * 1.6, vec3f(1.3));
}
`;

const done = new WeakSet<pc.StandardMaterial>();
/** Make a material take its light from a `Lit` instead of the sky and the sun of the scene. */
export function gridLit(device: pc.GraphicsDevice, m: pc.StandardMaterial): void {
  if (done.has(m)) return;
  done.add(m);
  for (const [lang, ambient, local] of [[pc.SHADERLANGUAGE_GLSL, AMBIENT_GLSL, LOCAL_GLSL], [pc.SHADERLANGUAGE_WGSL, AMBIENT_WGSL, LOCAL_WGSL]] as const) {
    const own = m.getShaderChunks(lang), mirror = pc.ShaderChunks.get(device, lang).get('reflectionEnvPS');
    own.set('ambientPS', ambient);
    if (mirror) own.set('reflectionEnvPS', local + mirror.replace('calcReflection(reflDir, gloss),', 'localMirror(calcReflection(reflDir, gloss), reflDir),'));
  }
  m.shaderChunksVersion = '2.24';
  const l = new Lit();
  m.setParameter('uShR', l.r); m.setParameter('uShG', l.g); m.setParameter('uShB', l.b); m.setParameter('uSunCol', l.sun);
  m.update();
}

/** Where the sun stands on the map on screen, for all of the above. */
export function setGridSun(device: pc.GraphicsDevice, grid: LightGrid): void { device.scope.resolve('uSunDir').setValue(grid.sunDir); }
