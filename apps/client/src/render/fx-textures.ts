import * as pc from 'playcanvas';
import { pinUnlit } from './lightmap.ts';
import { compress } from './textures.ts';

/** Smooth random hills that repeat: every flame, puff and splash is cut out of these. 0 to 1. */
function hills(size: number): (x: number, y: number) => number {
  const h = new Float32Array(size * size);
  let seed = 11, amp = 1, lo = 9, hi = -9;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let cells = 4; cells <= size / 4; cells *= 2, amp *= 0.55) {
    const g = Float32Array.from({ length: cells * cells }, rnd), k = cells / size;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = x * k, v = y * k, i = Math.floor(u), j = Math.floor(v), f = u - i, q = v - j, a = f * f * (3 - 2 * f), b = q * q * (3 - 2 * q), i1 = (i + 1) % cells, j1 = ((j + 1) % cells) * cells, j0 = j * cells;
      h[y * size + x] += amp * ((g[j0 + i] * (1 - a) + g[j0 + i1] * a) * (1 - b) + (g[j1 + i] * (1 - a) + g[j1 + i1] * a) * b);
    }
  }
  for (const v of h) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (let i = 0; i < h.length; i++) h[i] = (h[i] - lo) / (hi - lo);
  const m = size - 1;
  return (x, y) => {
    x *= size; y *= size;
    const i = Math.floor(x), j = Math.floor(y), f = x - i, q = y - j, a = (j & m) * size, b = ((j + 1) & m) * size, i0 = i & m, i1 = (i + 1) & m;
    return (h[a + i0] * (1 - f) + h[a + i1] * f) * (1 - q) + (h[b + i0] * (1 - f) + h[b + i1] * f) * q;
  };
}

const sat = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v), ramp = (a: number, b: number, v: number) => { const t = sat((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Colour of burning gas by heat: dark red, orange, yellow, nearly white. */
const heat = (t: number, o: number[]) => { o[0] = 0.55 + 0.45 * ramp(0, 0.35, t); o[1] = 0.12 + 0.62 * ramp(0.08, 0.6, t) + 0.22 * ramp(0.6, 1, t); o[2] = 0.02 + 0.2 * ramp(0.3, 0.7, t) + 0.62 * ramp(0.65, 1, t); };

/**
 * Tiles of the effect sheet (8 x 8). `SHEET` names the first of several: other shapes of the same thing, or the frames
 * of a short film.
 */
export const TILE = { puff: 0, wisp: 1, spark: 2, glow: 3, hole: 4, holeMetal: 5, holeWood: 6, scorch: 7, blood0: 8, blood1: 9, ring: 10, drop: 11, chip: 12, tracer: 13, fire: 14, dust: 15, streak: 52 } as const;
export const SHEET = { smoke: [16, 4], burst: [20, 4], plume: [24, 4], dust: [28, 8], fire: [36, 8], mist: [44, 4], star: [48, 4] } as const;

/** What particles are drawn with, unlit, in the world and in front of the gun. */
export function fxMaterial(device: pc.GraphicsDevice, additive: boolean): pc.StandardMaterial {
  const m = new pc.StandardMaterial(), tex = fxAtlas(device);
  m.diffuse = new pc.Color(0, 0, 0); m.specular = new pc.Color(0, 0, 0); m.emissive = new pc.Color(1, 1, 1);
  m.emissiveMap = m.opacityMap = tex;
  m.emissiveVertexColor = m.opacityVertexColor = true;
  m.useLighting = m.useSkybox = false;
  pinUnlit(m);
  m.opacityMapChannel = m.opacityVertexColorChannel = 'a';
  m.blendType = additive ? pc.BLEND_ADDITIVEALPHA : pc.BLEND_NORMAL;
  m.depthWrite = false;
  m.cull = pc.CULLFACE_NONE;
  m.update();
  return m;
}

/** Prepare the sheet in a quarter of the memory, where the graphics card can. Without this call it is painted at first use. */
export async function loadFxAtlas(device: pc.GraphicsDevice): Promise<void> {
  const c = paintFx(), bmp = await createImageBitmap(c, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const small = await compress(device, bmp, 'color', false, 'fx-atlas', { u: pc.ADDRESS_CLAMP_TO_EDGE, v: pc.ADDRESS_CLAMP_TO_EDGE });
  bmp.close();
  if (small) { atlas = small; c.width = c.height = 0; } else atlas = plain(device, c);
}

let atlas: pc.Texture | null = null;
/** All particle and decal art on one sheet, painted in code. */
export const fxAtlas = (device: pc.GraphicsDevice): pc.Texture => (atlas ??= plain(device, paintFx()));

function plain(device: pc.GraphicsDevice, c: HTMLCanvasElement): pc.Texture {
  const t = new pc.Texture(device, {
    name: 'fx-atlas', width: c.width, height: c.height, format: pc.PIXELFORMAT_SRGBA8, mipmaps: true,
    minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR,
    addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE,
  });
  t.setSource(c);
  return t;
}

function paintFx(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 2048;
  const g = c.getContext('2d')!;
  const T = 256, N = hills(256);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const tile = (i: number, f: () => void) => {
    g.save();
    // The sheet is sampled bottom-up in V for quads built in QuadBatch.add.
    g.translate((i % 8) * T, Math.floor(i / 8) * T);
    g.beginPath(); g.rect(2, 2, T - 4, T - 4); g.clip();
    g.translate(T / 2, T / 2);
    f();
    g.restore();
  };
  /** Paint a tile point by point. `f` gets the place from -1 to 1 (y up) and fills in red, green, blue and cover. */
  const img = g.createImageData(T, T), o = [0, 0, 0, 0];
  const film = (i: number, f: (x: number, y: number, o: number[]) => void) => {
    const d = img.data;
    for (let y = 0, k = 0; y < T; y++) for (let x = 0; x < T; x++, k += 4) {
      const u = (x + 0.5) / 128 - 1, v = (y + 0.5) / 128 - 1;
      f(u, v, o);
      // Nothing may touch the edge of its tile.
      const edge = ramp(0, 0.1, 1 - Math.max(Math.abs(u), Math.abs(v)));
      d[k] = sat(o[0]) * 255; d[k + 1] = sat(o[1]) * 255; d[k + 2] = sat(o[2]) * 255; d[k + 3] = sat(o[3]) * edge * 255;
    }
    g.putImageData(img, (i % 8) * T, Math.floor(i / 8) * T);
  };
  /** A billow: thick in the middle, torn at the rim, lit from above. `gone` 0 to 1 wears it away. */
  const billow = (x: number, y: number, k: number, size: number, tear: number, gone: number, out: number[], relief = 1.7) => {
    const thick = (a: number, b: number) => {
      const w = N(a * 0.13 + k * 0.37, b * 0.13 + k * 0.61) - 0.5, r = Math.hypot(a + w * 0.5, b + w * 0.4) / size;
      return 1 - r + (N(a * 0.24 + k * 0.29 + w * 0.2, b * 0.24 + k * 0.83) - 0.5) * tear - gone;
    };
    const d = thick(x, y), light = d - thick(x + 0.05, y + 0.1);
    out[0] = out[1] = out[2] = sat(0.7 + light * relief + y * 0.12);
    out[3] = ramp(0, 0.55, d);
  };
  for (let k = 0; k < SHEET.smoke[1]; k++) film(SHEET.smoke[0] + k, (x, y, q) => billow(x, y, k + 1, 0.82, 1.15, 0, q, 0.75));
  for (let k = 0; k < SHEET.dust[1]; k++) { const t = k / (SHEET.dust[1] - 1); film(SHEET.dust[0] + k, (x, y, q) => { billow(x, y, 7 + t * 0.12, 0.42 + 0.5 * Math.sqrt(t), 0.9 + t * 0.9, t * 0.42, q); q[3] *= 1 - t * 0.35; }); }
  for (let k = 0; k < SHEET.fire[1]; k++) {
    const t = k / (SHEET.fire[1] - 1);
    film(SHEET.fire[0] + k, (x, y, q) => { billow(x, y, 13 + t * 0.16, 0.5 + 0.42 * Math.sqrt(t), 1.5, t * 0.3, q); const c = q[3] * (1.15 - t * 0.75) + (q[0] - 0.7) * 0.9; heat(c, q); q[3] = ramp(0.02, 0.5, q[3]) * (1 - t * 0.5); });
  }
  // Seen along the barrel: a hot heart and a few torn tongues of different length.
  for (let k = 0; k < SHEET.burst[1]; k++) film(SHEET.burst[0] + k, (x, y, q) => {
    const r = Math.hypot(x, y), a = Math.atan2(y, x) / 6.2832 + 0.5, w = N(x * 0.3 + k * 0.21, y * 0.3 + k * 0.47) - 0.5;
    const lobe = N(a + k * 0.23 + w * 0.06, 0.13 + k * 0.31), again = N(a + w * 0.05, 0.71 + k * 0.17), wrap = ramp(0, 0.08, Math.min(a, 1 - a));
    const long = 0.26 + 0.62 * ramp(0.42, 0.9, lobe * wrap + again * (1 - wrap)), d = 1 - r / long + w * 0.7;
    heat(sat(d * 0.75 + ramp(0.42, 0, r) * 0.6), q);
    q[3] = ramp(0, 0.6, d) * 0.9 + ramp(0.5, 0, r) * 0.35;
  });
  // The flash the shooter sees: a small white heart and a few sharp spikes of uneven length.
  for (let k = 0; k < SHEET.star[1]; k++) {
    const spikes = Array.from({ length: 5 + (k & 1) }, (_, i, a = (i + (rnd() - 0.5) * 0.55) / (5 + (k & 1))) => ({ a: a * 6.2832 + k * 0.7, long: i % 2 ? 0.45 + rnd() * 0.2 : 0.72 + rnd() * 0.24, wide: 0.075 + rnd() * 0.05 }));
    film(SHEET.star[0] + k, (x, y, q) => {
      const n = N(x * 0.5 + k * 0.29, y * 0.5 + k * 0.13) - 0.5, core = 1 - Math.hypot(x, y) / 0.34;
      let d = core;
      for (const { a, long, wide } of spikes) {
        const u = x * Math.cos(a) + y * Math.sin(a), v = Math.abs(y * Math.cos(a) - x * Math.sin(a) + n * 0.07 * u);
        if (u > 0 && u < long) d = Math.max(d, (1 - u / long) * (1 - v / (wide * (1.15 - u / long))) * 0.95);
      }
      heat(sat(d * 1.25 + 0.12), q);
      q[3] = ramp(0, 0.42, d + n * 0.12);
    });
  }
  // Left by a fast blade: bright along the point, nothing at the handle. The same from side to side, so that pieces join up.
  { const d = img.data; for (let y = 0, k = 0; y < T; y++) for (let x = 0; x < T; x++, k += 4) { const t = x / T; d[k] = d[k + 1] = d[k + 2] = 255; d[k + 3] = 255 * ramp(0.05, 0.9, t) ** 1.6 * ramp(1, 0.95, t); } g.putImageData(img, (TILE.streak % 8) * T, Math.floor(TILE.streak / 8) * T); }
  // Seen from the side: gas shooting out to the right, torn more and more on its way.
  for (let k = 0; k < SHEET.plume[1]; k++) film(SHEET.plume[0] + k, (x, y, q) => {
    const t = (x + 1) / 2, n = N(t * 0.5 + k * 0.27, y * 0.36 + k * 0.53) - 0.5, wide = 0.1 + 0.42 * Math.sqrt(t) * (1 - t * 0.72);
    const d = 1 - Math.abs(y + n * t * 0.45) / wide - t * t * 0.75 + n * (0.25 + t * 2);
    heat(sat(d * 0.85 + (0.4 - t) * 0.5), q);
    q[3] = ramp(0, 0.65, d) * ramp(0, 0.05, t);
  });
  // Fine spray: droplets of all sizes in a thin cloud.
  for (let k = 0; k < SHEET.mist[1]; k++) film(SHEET.mist[0] + k, (x, y, q) => {
    const r = Math.hypot(x, y), n = N(x * 0.9 + k * 0.31, y * 0.9 + k * 0.7), c = N(x * 0.2 + k * 0.5, y * 0.2 + k * 0.1);
    q[0] = q[1] = q[2] = 0.75 + n * 0.25;
    q[3] = (ramp(0.56, 0.7, n + (0.5 - r) * 0.35) * 0.85 + 0.3 * ramp(0.3, 0.8, c)) * ramp(0.95, 0.25, r + (c - 0.5) * 0.6);
  });
  const blob = (x: number, y: number, r: number, c: string, a: number) => {
    const d = g.createRadialGradient(x, y, 0, x, y, r);
    d.addColorStop(0, `rgba(${c},${a})`); d.addColorStop(0.5, `rgba(${c},${a * 0.45})`); d.addColorStop(1, `rgba(${c},0)`);
    g.fillStyle = d; g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  tile(TILE.spark, () => { const d = g.createLinearGradient(-120, 0, 120, 0); d.addColorStop(0, 'rgba(255,255,255,0)'); d.addColorStop(0.8, 'rgba(255,255,255,1)'); d.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = d; g.beginPath(); g.ellipse(0, 0, 120, 14, 0, 0, 7); g.fill(); });
  tile(TILE.glow, () => { blob(0, 0, 122, '255,255,255', 0.6); blob(0, 0, 50, '255,255,255', 1); });
  tile(TILE.tracer, () => { for (const [h, a] of [[26, 0.25], [12, 0.5], [5, 1]] as const) { const d = g.createLinearGradient(-124, 0, 124, 0); d.addColorStop(0, 'rgba(255,255,255,0)'); d.addColorStop(0.85, `rgba(255,255,255,${a})`); d.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = d; g.fillRect(-124, -h / 2, 248, h); } });
  film(TILE.puff, (x, y, q) => billow(x, y, 21, 0.86, 0.8, 0, q));
  film(TILE.wisp, (x, y, q) => { billow(x, y, 23, 0.8, 1.7, 0.08, q); q[3] *= 0.8; });
  film(TILE.dust, (x, y, q) => billow(x, y, 25, 0.8, 1.3, 0, q));
  film(TILE.fire, (x, y, q) => { billow(x, y, 27, 0.75, 1.5, 0, q); heat(q[3], q); });
  film(TILE.ring, (x, y, q) => { const r = Math.hypot(x, y); q[0] = q[1] = q[2] = 1; q[3] = ramp(0.5, 0.84, r) * ramp(0.94, 0.86, r) * 0.6; });
  const cracks = (n: number, len: number, c: string, w: number) => {
    g.strokeStyle = c; g.lineWidth = w;
    for (let i = 0; i < n; i++) { let a = (i / n) * 6.283 + rnd(), x = 0, y = 0; g.beginPath(); g.moveTo(0, 0); for (let k = 0; k < 4; k++) { a += (rnd() - 0.5) * 0.9; x += Math.cos(a) * len * 0.25; y += Math.sin(a) * len * 0.25; g.lineTo(x, y); } g.stroke(); }
  };
  const ragged = (r: number, c: string) => { g.fillStyle = c; g.beginPath(); for (let i = 0; i < 26; i++) { const a = (i / 26) * 6.283, k = r * (0.78 + rnd() * 0.44); g.lineTo(Math.cos(a) * k, Math.sin(a) * k); } g.closePath(); g.fill(); };
  tile(TILE.hole, () => { ragged(84, 'rgba(150,138,120,0.4)'); ragged(56, 'rgba(112,100,84,0.75)'); cracks(9, 110, 'rgba(40,32,26,0.55)', 2.5); ragged(34, 'rgba(46,38,30,0.95)'); ragged(22, 'rgba(8,6,5,1)'); });
  tile(TILE.holeMetal, () => { blob(0, 0, 70, '30,30,32', 0.8); g.strokeStyle = 'rgba(205,205,210,0.9)'; g.lineWidth = 7; g.beginPath(); g.arc(0, 0, 31, 0, 7); g.stroke(); ragged(26, 'rgba(6,6,7,1)'); });
  tile(TILE.holeWood, () => { for (let i = 0; i < 16; i++) { g.fillStyle = rnd() < 0.5 ? 'rgba(214,178,120,0.85)' : 'rgba(96,66,38,0.8)'; g.fillRect(-6 + (rnd() - 0.5) * 44, -80 * rnd() - 6, 5, 40 + rnd() * 90); } ragged(26, 'rgba(12,8,5,1)'); });
  tile(TILE.scorch, () => { for (let i = 0; i < 90; i++) { const a = rnd() * 6.283, d = Math.sqrt(rnd()) * 84; blob(Math.cos(a) * d, Math.sin(a) * d, 34, '14,11,9', 0.2); } });
  for (const t of [TILE.blood0, TILE.blood1]) {
    tile(t, () => { g.fillStyle = 'rgba(255,255,255,0.92)'; for (let i = 0; i < 46; i++) { const a = rnd() * 6.283, d = rnd() ** 1.6 * 112, r = (1 - d / 125) * 26 * rnd() + 2; g.beginPath(); g.ellipse(Math.cos(a) * d, Math.sin(a) * d, r * (1 + rnd()), r, a, 0, 7); g.fill(); } });
  }
  tile(TILE.drop, () => { g.fillStyle = '#fff'; g.beginPath(); g.ellipse(0, 0, 58, 40, 0.4, 0, 7); g.fill(); });
  tile(TILE.chip, () => ragged(72, 'rgba(255,255,255,1)'));
  return c;
}
