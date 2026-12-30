import * as pc from 'playcanvas';
import type { CollisionWorld } from '@sandline/shared/physics/world.ts';
import { createTrace } from '@sandline/shared/physics/world.ts';
import { type Vec3, vec3 } from '@sandline/shared/math/vec3.ts';

/** Objects outside the sun's reach use this light mask: the sun skips them, explosions do not. */
export const MASK_LIT = 1, MASK_BAKED = 2;

/** World units per texel on the map itself, and on small dressing such as window frames. */
const LUXEL = 12, LUXEL_SMALL = 24;
const PAD = 1, WIDTH = 2048;
/** Indirect light is stored as an sRGB colour between 0 and this. */
export const LIGHT_SCALE = 2;

/** A flat rectangle of texels. Texel (i, j) lies at o + u*i + v*j; the outermost ones lie on the edges, so neighbours match. */
export interface Chart { x: number; y: number; w: number; h: number; o: Vec3; u: Vec3; v: Vec3; n: Vec3; a: Vec3; b: Vec3; s0: number; t0: number; ds: number; dt: number; small: boolean;
  /** Curved surface: one texel for each point, row by row, with the surface's own directions there. */
  points?: { p: Vec3[]; n: Vec3[] } }

/**
 * All light on the map, worked out ahead of time by `npm run bake` (tools/bake-light.ts) and stored in one texture:
 * RGB is the light from the sky and bounced off other surfaces, alpha is how much of the sun is visible. The game
 * needs no shadow passes, and the sun still reacts to the bumps of each surface.
 */
export class Lightmap {
  readonly charts: Chart[] = [];
  /** Triangles of the dressing, nine numbers each: the baker lets them cast shadows. */
  readonly occluders: number[] = [];
  /** Light of signs and flames in the dressing, for the baker. */
  readonly lamps: { pos: Vec3; color: [number, number, number] }[] = [];
  width = WIDTH;
  height = 0;
  private readonly pending: { uv: number[]; at: number; chart: Chart; s: number; t: number }[] = [];
  private readonly mats = new Set<pc.StandardMaterial>();
  private readonly sun: Vec3;
  private readonly tr = createTrace();

  constructor(sunDir: Vec3) {
    const l = Math.hypot(sunDir.x, sunDir.y, sunDir.z);
    this.sun = vec3(sunDir.x / l, sunDir.y / l, sunDir.z / l);
  }

  /** Reserve texels for a flat polygon. Pieces cut from it can share the result through `add`. */
  chart(verts: Vec3[], n: Vec3, small = false): Chart {
    // Axes along the face: horizontal, and up the slope.
    const a = Math.abs(n.y) > 0.99 ? vec3(1, 0, 0) : norm(vec3(n.z, 0, -n.x));
    const b = vec3(n.y * a.z - n.z * a.y, n.z * a.x - n.x * a.z, n.x * a.y - n.y * a.x);
    let s0 = Infinity, t0 = Infinity, s1 = -Infinity, t1 = -Infinity;
    for (const p of verts) {
      const s = dot(p, a), t = dot(p, b);
      s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t);
    }
    const L = small ? LUXEL_SMALL : LUXEL, w = Math.max(2, Math.ceil((s1 - s0) / L) + 1), h = Math.max(2, Math.ceil((t1 - t0) / L) + 1);
    const p = verts[0], ds = s0 - dot(p, a), dt = t0 - dot(p, b), du = (s1 - s0) / (w - 1), dv = (t1 - t0) / (h - 1);
    const c: Chart = {
      x: 0, y: 0, w, h, n, a, b, s0, t0, ds: s1 - s0 || 1, dt: t1 - t0 || 1, small,
      o: vec3(p.x + a.x * ds + b.x * dt, p.y + a.y * ds + b.y * dt, p.z + a.z * ds + b.z * dt),
      u: vec3(a.x * du, a.y * du, a.z * du), v: vec3(b.x * dv, b.y * dv, b.z * dv),
    };
    this.charts.push(c);
    return c;
  }

  /** Four corners of a curved surface, in order round it. Neighbours agree at the corners they share, so no edge shows. */
  patch(p: Vec3[], n: Vec3[], uv: number[]): void {
    const d = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
    const c: Chart = { x: 0, y: 0, w: 2, h: 2, n: n[0], a: n[1], b: n[2], s0: 0, t0: 0, ds: 1, dt: 1, small: true, o: p[0], u: d(p[1], p[0]), v: d(p[3], p[0]), points: { p: [p[0], p[1], p[3], p[2]], n: [n[0], n[1], n[3], n[2]] } };
    this.charts.push(c);
    for (const [s, t] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { this.pending.push({ uv, at: uv.length, chart: c, s, t }); uv.push(0, 0); }
  }

  /** Curved surface of `h` rows of `w` points each. Its faces share their corners, here and in the mesh. */
  grid(p: Vec3[], n: Vec3[], w: number, uv: number[]): void {
    const h = p.length / w, z = vec3(), c: Chart = { x: 0, y: 0, w, h, n: n[0], a: n[w - 1], b: n[p.length - 1], s0: 0, t0: 0, ds: 1, dt: 1, small: true, o: p[0], u: z, v: z, points: { p, n } };
    this.charts.push(c);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { this.pending.push({ uv, at: uv.length, chart: c, s: i / (w - 1), t: j / (h - 1) }); uv.push(0, 0); }
  }

  /** Append a polygon's lightmap coordinates to `uv` (filled in by `pack`). */
  add(verts: Vec3[], c: Chart, uv: number[]): void {
    for (const p of verts) {
      this.pending.push({ uv, at: uv.length, chart: c, s: (dot(p, c.a) - c.s0) / c.ds, t: (dot(p, c.b) - c.t0) / c.dt });
      uv.push(0, 0);
    }
  }

  /** Lay the charts out. Call after every `add`, before the coordinates go into a mesh. */
  pack(): void {
    let x = 0, y = 0, row = 0;
    for (const c of [...this.charts].sort((p, q) => q.h - p.h)) {
      const w = c.w + PAD * 2, h = c.h + PAD * 2;
      if (x + w > WIDTH) { x = 0; y += row; row = 0; }
      c.x = x + PAD; c.y = y + PAD;
      x += w; row = Math.max(row, h);
    }
    this.height = Math.ceil((y + row) / 4) * 4;
    for (const p of this.pending) {
      p.uv[p.at] = (p.chart.x + 0.5 + p.s * (p.chart.w - 1)) / this.width;
      p.uv[p.at + 1] = (p.chart.y + 0.5 + p.t * (p.chart.h - 1)) / this.height;
    }
    this.pending.length = 0;
  }

  /** Changes whenever the map's faces do, so an old bake is never shown on a new map. */
  key(): number {
    let k = 2166136261;
    const add = (v: number) => { k = Math.imul(k ^ Math.round(v * 8), 16777619); };
    for (const c of this.charts) { add(c.x); add(c.y); add(c.w); add(c.h); add(c.o.x); add(c.o.y); add(c.o.z); add(c.n.x * 99); add(c.n.y * 99); add(c.n.z * 99); for (const q of c.points?.p ?? []) { add(q.x); add(q.y); add(q.z); } }
    add(this.sun.x * 999); add(this.sun.y * 999); add(this.sun.z * 999);
    for (const l of this.lamps) { add(l.pos.x); add(l.pos.y); add(l.pos.z); for (const c of l.color) add(c * 99); }
    return k >>> 0;
  }

  apply(m: pc.StandardMaterial): void { this.mats.add(m); }

  /** Whether sunlight reaches a point. */
  reaches(world: CollisionWorld, x: number, y: number, z: number): boolean {
    const S = this.sun, o = vec3();
    return world.trace(vec3(x, y, z), vec3(x + S.x * 1400, y + S.y * 1400, z + S.z * 1400), o, o, this.tr).fraction === 1;
  }

  /** Fetch the baked light and hand it to the materials. Without a matching file, a plain sun-and-shade version is made here. */
  async load(device: pc.GraphicsDevice, url: string, world: CollisionWorld, sun: pc.LightComponent): Promise<void> {
    const texels = (await this.fetchBake(url)) ?? this.quickBake(world);
    const tex = new pc.Texture(device, {
      name: 'lightmap', width: this.width, height: this.height, format: pc.PIXELFORMAT_SRGBA8, mipmaps: false,
      minFilter: pc.FILTER_LINEAR, magFilter: pc.FILTER_LINEAR, addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE, levels: [texels],
    });
    const lin = (c: number) => (Math.pow(c, 2.2) * sun.intensity).toFixed(4), S = this.sun;
    const dir = [S.x, S.y, S.z].map((v) => v.toFixed(5)).join(', '), col = [sun.color.r, sun.color.g, sun.color.b].map(lin).join(', ');
    for (const m of this.mats) {
      m.lightMap = tex;
      m.lightMapUv = 1;
      const G = m.getShaderChunks(pc.SHADERLANGUAGE_GLSL), W = m.getShaderChunks(pc.SHADERLANGUAGE_WGSL);
      G.set('lightmapPS', READ_GLSL); G.set('lightmapAddPS', addGlsl(dir, col));
      W.set('lightmapPS', READ_WGSL); W.set('lightmapAddPS', addWgsl(dir, col));
      m.shaderChunksVersion = '2.24';
      m.update();
    }
  }

  /** Forget how the light was laid out, once it is in the meshes. On a large map that is some hundred megabytes. */
  release(): void { this.charts.length = this.occluders.length = this.lamps.length = 0; this.mats.clear(); }

  private async fetchBake(url: string): Promise<Uint8Array | null> {
    try {
      const res = await fetch(url);
      if (!res.ok || !res.body) return null;
      const raw = new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
      const head = new DataView(raw.buffer, 0, 12), size = this.width * this.height;
      if (head.getUint32(0, true) !== this.key() || head.getUint32(4, true) !== this.width || head.getUint32(8, true) !== this.height) {
        console.warn('[light] the baked light belongs to another version of the map. Run: npm run bake');
        return null;
      }
      return unfilter(raw.subarray(12), this.width, size);
    } catch (e) {
      console.warn('[light] no baked light', e);
      return null;
    }
  }

  private quickBake(world: CollisionWorld): Uint8Array {
    const out = new Uint8Array(this.width * this.height * 4);
    for (const c of this.charts) {
      const face = dot(c.n, this.sun), sky = 0.5 + 0.2 * c.n.y, rgb = [sky, sky * 0.97, sky * 0.92].map((v) => toByte(v / LIGHT_SCALE));
      this.each(c, (i, j, at) => {
        const q = c.points?.p[j * c.w + i], x = q ? q.x + c.n.x : c.o.x + c.u.x * i + c.v.x * j + c.n.x, y = q ? q.y + c.n.y : c.o.y + c.u.y * i + c.v.y * j + c.n.y, z = q ? q.z + c.n.z : c.o.z + c.u.z * i + c.v.z * j + c.n.z;
        out[at] = rgb[0]; out[at + 1] = rgb[1]; out[at + 2] = rgb[2];
        out[at + 3] = face > 0 && this.reaches(world, x, y, z) ? 255 : 0;
      });
    }
    return out;
  }

  /** Visit every texel of a chart, border included, with the clamped texel it repeats. */
  each(c: Chart, f: (i: number, j: number, at: number) => void): void {
    for (let j = -PAD; j < c.h + PAD; j++) for (let i = -PAD; i < c.w + PAD; i++) {
      f(Math.min(c.w - 1, Math.max(0, i)), Math.min(c.h - 1, Math.max(0, j)), ((c.y + j) * this.width + c.x + i) * 4);
    }
  }
}

/** The four channels lie one after another, each as differences to the texel on the left: that packs far smaller. */
export function filter(px: Uint8Array, width: number, size: number): Uint8Array {
  const out = new Uint8Array(size * 4);
  for (let c = 0; c < 4; c++) for (let i = 0; i < size; i++) out[c * size + i] = px[i * 4 + c] - (i % width ? px[(i - 1) * 4 + c] : 0);
  return out;
}
export function unfilter(d: Uint8Array, width: number, size: number): Uint8Array {
  const out = new Uint8Array(size * 4);
  for (let c = 0; c < 4; c++) for (let i = 0, v = 0; i < size; i++) { v = (i % width ? v : 0) + d[c * size + i] & 255; out[i * 4 + c] = v; }
  return out;
}

/** Linear 0..1 to an sRGB byte. */
export function toByte(v: number, dither = 0.5): number {
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.floor(s * 255 + dither)));
}

const READ_GLSL = `
float dSunSeen;
void getLightMap() {
	vec4 baked = texture2D({STD_LIGHT_TEXTURE_NAME}, {STD_LIGHT_TEXTURE_UV});
	dLightmap = baked.rgb * ${LIGHT_SCALE.toFixed(1)};
	dSunSeen = baked.a;
}
`;
const READ_WGSL = `
var<private> dSunSeen: f32;
fn getLightMap() {
	let baked: vec4f = textureSample({STD_LIGHT_TEXTURE_NAME}, {STD_LIGHT_TEXTURE_NAME}Sampler, {STD_LIGHT_TEXTURE_UV});
	dLightmap = baked.rgb * ${LIGHT_SCALE.toFixed(1)};
	dSunSeen = baked.a;
}
`;
// The sun is added here instead of as a light: its shadow is baked, its angle to each bump is not.
const addGlsl = (dir: string, col: string) => `
void addLightMap(vec3 lightmap, vec3 dir, vec3 worldNormal, vec3 viewDir, vec3 reflectionDir, float gloss, vec3 specularity, vec3 vertexNormal, mat3 tbn) {
	const vec3 sunDir = vec3(${dir});
	vec3 sun = vec3(${col}) * dSunSeen * max(dot(worldNormal, sunDir), 0.0);
	// Most light in the shade comes from above: it catches the upper side of each bump.
	lightmap *= clamp(1.0 + 0.8 * (worldNormal.y - vertexNormal.y), 0.55, 1.35);
	#ifdef LIT_AO
		dDiffuseLight += lightmap * litArgs_ao + sun;
		litArgs_ao *= clamp(dot(lightmap, vec3(0.55)), 0.0, 1.0);
	#else
		dDiffuseLight += lightmap + sun;
	#endif
	#ifdef LIT_SPECULAR
		float power = exp2(1.0 + gloss * 9.0);
		dSpecularLight += sun * specularity * (power + 2.0) * 0.125 * pow(max(dot(worldNormal, normalize(sunDir + viewDir)), 0.0), power);
	#endif
}
`;
const addWgsl = (dir: string, col: string) => `
fn addLightMap(baked: vec3f, dir: vec3f, worldNormal: vec3f, viewDir: vec3f, reflectionDir: vec3f, gloss: f32, specularity: vec3f, vertexNormal: vec3f, tbn: mat3x3f) {
	let sunDir = vec3f(${dir});
	let sun = vec3f(${col}) * dSunSeen * max(dot(worldNormal, sunDir), 0.0);
	let lightmap = baked * clamp(1.0 + 0.8 * (worldNormal.y - vertexNormal.y), 0.55, 1.35);
	#ifdef LIT_AO
		dDiffuseLight = dDiffuseLight + lightmap * litArgs_ao + sun;
		litArgs_ao = litArgs_ao * clamp(dot(lightmap, vec3f(0.55)), 0.0, 1.0);
	#else
		dDiffuseLight = dDiffuseLight + lightmap + sun;
	#endif
	#ifdef LIT_SPECULAR
		let power = exp2(1.0 + gloss * 9.0);
		dSpecularLight = dSpecularLight + sun * specularity * (power + 2.0) * 0.125 * pow(max(dot(worldNormal, normalize(sunDir + viewDir)), 0.0), power);
	#endif
}
`;

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = (v: Vec3) => { const l = Math.hypot(v.x, v.y, v.z) || 1; return vec3(v.x / l, v.y / l, v.z / l); };

/** Switch a model between sunlit and shaded. Cheap enough to call when it crosses a shadow. */
export function setSunlit(renders: pc.RenderComponent[], lit: boolean): void {
  for (const r of renders) for (const mi of r.meshInstances) mi.mask = lit ? MASK_LIT : MASK_BAKED;
}

/**
 * Unlit materials keep whatever `lightMaskDynamic` the engine's previously
 * built shader left behind, so their shader key could change mid-game and force
 * a recompile (a visible freeze). Pin it.
 */
export function pinUnlit(m: pc.StandardMaterial): void {
  m.onUpdateShader = (o) => { o.litOptions.lightMaskDynamic = 1; return o; };
}
