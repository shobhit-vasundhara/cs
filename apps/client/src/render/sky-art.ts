/** Painted skies: each is a function of the direction one looks in, so the game and the light baker see the same one. */
export type SkyArt = 'neon' | 'temple' | 'moon' | 'polar' | 'office';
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

/** Where the Earth stands over the moon, and its size (radians). */
const EARTH = unit(-0.3, 0.42, -0.86), EARTH_R = 0.17, EARTH_X = unit(EARTH[2], 0, -EARTH[0]), EARTH_Y = cross(EARTH, EARTH_X);

const SKIES: Record<SkyArt, (x: number, y: number, z: number, px: number, py: number) => RGB> = {
  /** Low cloud over a city that never sleeps, lit from below. */
  neon(x, y, z) {
    const up = Math.max(0, y), low = Math.exp(-up * 3.6), side = 0.5 + 0.5 * Math.sin(Math.atan2(x, z) * 2 + 0.8), k = 1 / (up + 0.28);
    const cloud = step(0.38, 0.75, noise(x * k * 1.4, 3, z * k * 1.4, 5)), glow = blend([0.5, 0.07, 0.42], [0.04, 0.3, 0.52], side);
    const c = blend([0.012, 0.014, 0.045], [0.06, 0.035, 0.12], cloud), g = low * (0.5 + 0.6 * cloud) + 0.09 * cloud;
    return [c[0] + glow[0] * g, c[1] + glow[1] * g, c[2] + glow[2] * g];
  },
  /** Humid morning with towering clouds. */
  temple(x, y, z) {
    const up = Math.max(0, y), k = 1 / (up + 0.22), n = noise(x * k * 1.1 + 7, 1, z * k * 1.1, 6), cloud = step(0.5, 0.68, n), shade = step(0.55, 0.85, n);
    const sky = blend([0.62, 0.76, 0.66], [0.1, 0.31, 0.5], Math.pow(up, 0.55));
    return blend(sky, blend([1.05, 1.02, 0.94], [0.58, 0.66, 0.68], shade), cloud * step(0, 0.16, up) * 0.92);
  },
  /** Black sky, the Milky Way, and home. */
  moon(x, y, z, px, py) {
    const d = x * EARTH[0] + y * EARTH[1] + z * EARTH[2], reach = Math.sin(EARTH_R);
    if (d > 0) {
      const p = (x * EARTH_X[0] + y * EARTH_X[1] + z * EARTH_X[2]) / reach, q = (x * EARTH_Y[0] + y * EARTH_Y[1] + z * EARTH_Y[2]) / reach, rr = p * p + q * q;
      if (rr < 1) {
        const w = Math.sqrt(1 - rr), day = clamp((p * 0.55 - q * 0.35 + w * 0.76) * 1.15 + 0.06), land = step(0.52, 0.56, noise(p * 1.7 + 4, q * 1.7, w * 1.7, 5)), cloud = step(0.5, 0.68, noise(p * 2.2, q * 3.4 + 9, w * 2.2, 6)), dry = noise(p * 3, q * 3, w * 3 + 5, 3);
        const c = blend(blend([0.02, 0.1, 0.32], blend([0.07, 0.2, 0.05], [0.4, 0.28, 0.13], dry), land), [0.95, 0.97, 1], cloud * 0.9), rim = Math.pow(1 - w, 2.4);
        return [(c[0] + rim * 0.2) * day, (c[1] + rim * 0.5) * day, (c[2] + rim * 1.1) * day];
      }
      if (rr < 1.35) { const h = (1.35 - rr) / 0.35, k = h * h * 0.35; return [0.05 * k, 0.25 * k, 0.8 * k]; }
    }
    const band = Math.exp(-((x * 0.5 + y * 0.62 - z * 0.6) ** 2) * 16), dust = band > 0.04 ? noise(x * 5, y * 5, z * 5, 5) : 0, s = stars(px, py, y, 0.0012 + band * 0.004) * 1.6, m = band * step(0.35, 0.8, dust) * 0.085;
    return [s + m * 1.05 + 0.002, s + m * 0.92 + 0.002, s * 1.08 + m * 1.15 + 0.004];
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

function unit(x: number, y: number, z: number): RGB { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; }
function cross(a: RGB, b: RGB): RGB { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
