/** Painted skies: each is a function of the direction one looks in, so the game and the light baker see the same one. */
export type SkyArt = 'temple' | 'polar' | 'office';
/** What a sky gives as soft light: its own colours times `gain`, plus an even `fill`; `ground` comes from below. */
export interface Ambient { gain: number; fill: readonly [number, number, number]; ground: readonly [number, number, number]; /** Share of colour taken out. */ mute: number }

type RGB = [number, number, number];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const step = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const blend = (a: RGB, b: RGB, t: number): RGB => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const rand = (x: number, y: number, z: number) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

/** Value noise in space, 0 to 1. */
function noise(x: number, y: number, z: number, oct: number): number {
  let sum = 0, amp = 0.5, tot = 0;
  for (let o = 0; o < oct; o++, x *= 2.03, y *= 2.03, z *= 2.03, amp *= 0.5) {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), f = x - i, g = y - j, h = z - k, a = f * f * (3 - 2 * f), b = g * g * (3 - 2 * g), c = h * h * (3 - 2 * h);
    const e = (q: number) => mix(mix(rand(i, j, k + q), rand(i + 1, j, k + q), a), mix(rand(i, j + 1, k + q), rand(i + 1, j + 1, k + q), a), b);
    sum += amp * mix(e(0), e(1), c); tot += amp;
  }
  return sum / tot;
}

/** Stars by texel; fewer near the poles, where texels crowd together. */
const stars = (px: number, py: number, y: number, share: number): number => { const r = rand(px, py, 77); return r < share * Math.sqrt(Math.max(0, 1 - y * y)) ? 0.5 + 2.5 * rand(px, py, 78) ** 5 : 0; };

const SKIES: Record<SkyArt, (x: number, y: number, z: number, px: number, py: number) => RGB> = {
  /** Humid morning with towering clouds. */
  temple(x, y, z) {
    const up = Math.max(0, y), k = 1 / (up + 0.22), n = noise(x * k * 1.1 + 7, 1, z * k * 1.1, 6), cloud = step(0.5, 0.68, n), shade = step(0.55, 0.85, n);
    const sky = blend([0.62, 0.76, 0.66], [0.1, 0.31, 0.5], Math.pow(up, 0.55));
    return blend(sky, blend([1.05, 1.02, 0.94], [0.58, 0.66, 0.68], shade), cloud * step(0, 0.16, up) * 0.92);
  },
  /** A lit room, never seen itself: only its reflections and its light on people. */
  office(x, y, z) {
    if (y < 0) return blend([0.6, 0.55, 0.47], [0.42, 0.38, 0.33], -y);
    const k = 1 / (y + 0.08), a = Math.abs(((x * k * 0.7 + 9.5) % 1) - 0.5), b = Math.abs(((z * k * 0.7 + 9.5) % 1) - 0.5), lamp = y > 0.12 && Math.hypot(a, b) < 0.1 ? 2.2 : 0;
    const wall = 0.76 + 0.24 * step(-0.9, 0.9, Math.sin(Math.atan2(x, z) * 3)), c = blend([0.6 * wall, 0.54 * wall, 0.45 * wall], [0.72, 0.67, 0.6], step(0.15, 0.45, y));
    return [c[0] + lamp, c[1] + lamp * 0.93, c[2] + lamp * 0.8];
  },
  /** Polar night: curtains of light, the last red of a sun that will not rise. */
  polar(x, y, z, px, py) {
    const up = Math.max(0, y), low = Math.exp(-up * 5), dusk = low * Math.pow(clamp(z * -0.75 + x * 0.6), 2), k = 1 / (up + 0.2), a = x * k, b = z * k;
    const c = blend([0.012, 0.03, 0.085], [0.07, 0.17, 0.27], low), s = stars(px, py, y, 0.0035) * (1 - low);
    let g = 0, v = 0;
    for (const o of [0, 11]) {
      const n = noise(a * 0.55 + o, 2, b * 0.55 - o, 3), line = Math.pow(clamp(1 - Math.abs(n - 0.5) * 7), 2), rays = 0.35 + 0.65 * noise(a * 5 + o, b * 5, 5, 3), e = line * rays * step(0.06, 0.3, up);
      g += e; v += e * step(0.35, 0.8, up);
    }
    return [c[0] + s + dusk * 0.75 + v * 0.3, c[1] + s + dusk * 0.27 + g * 0.62, c[2] + s * 1.1 + dusk * 0.12 + g * 0.3 + v * 0.38];
  },
};

/** The sky as an equirectangular picture, RGBE, top row first. */
export function paintSky(art: SkyArt, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4), f = SKIES[art];
  for (let j = 0; j < height; j++) {
    const lat = (0.5 - (j + 0.5) / height) * Math.PI, y = Math.sin(lat), r = Math.cos(lat);
    for (let i = 0; i < width; i++) {
      const a = ((i + 0.5) / width - 0.5) * 2 * Math.PI, [cr, cg, cb] = f(Math.sin(a) * r, y, Math.cos(a) * r, i, j), m = Math.max(cr, cg, cb), o = (j * width + i) * 4;
      if (m < 1e-6) continue;
      const e = Math.ceil(Math.log2(m)), s = 256 / 2 ** e;
      out[o] = Math.min(255, cr * s); out[o + 1] = Math.min(255, cg * s); out[o + 2] = Math.min(255, cb * s); out[o + 3] = e + 128;
    }
  }
  return out;
}
