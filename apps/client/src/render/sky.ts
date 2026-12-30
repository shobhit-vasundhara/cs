import * as pc from 'playcanvas';
import type { Ambient } from './sky-art.ts';

/**
 * Load an equirectangular Radiance .hdr, keep it as RGBE bytes, and build the
 * skybox cubemap plus the prefiltered environment atlas used for image-based
 * ambient light and reflections.
 */
export async function loadSky(app: pc.AppBase, url: string): Promise<Sky> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`sky ${url}: HTTP ${res.status}`);
  const picture = parseHdr(new Uint8Array(await res.arrayBuffer()));
  return makeSky(app, picture, picture);
}

/** What the scene needs of a sky: the picture, and its soft light and reflections. */
export interface Sky { skybox: pc.Texture; envAtlas: pc.Texture }

interface Picture { width: number; height: number; data: Uint8Array }

/** `soft` is the picture for the light, which can be a coarse one; `size` is that of the sky behind everything. */
export function makeSky(app: pc.AppBase, { width, height, data }: Picture, soft: Picture, ambient?: Ambient, size = 512): Sky {
  const device = app.graphicsDevice;
  const equirect = new pc.Texture(device, {
    name: 'sky-equirect',
    width,
    height,
    format: pc.PIXELFORMAT_RGBA8,
    type: pc.TEXTURETYPE_RGBE,
    projection: pc.TEXTUREPROJECTION_EQUIRECT,
    mipmaps: false,
    minFilter: pc.FILTER_NEAREST,
    magFilter: pc.FILTER_NEAREST,
    addressU: pc.ADDRESS_REPEAT,
    addressV: pc.ADDRESS_CLAMP_TO_EDGE,
    levels: [data],
  });
  const skybox = pc.EnvLighting.generateSkyboxCubemap(equirect, size);
  // Ambient light comes from a softened copy: see ambientSky.
  const ambientSrc = new pc.Texture(device, {
    name: 'sky-ambient',
    width: soft.width,
    height: soft.height,
    format: pc.PIXELFORMAT_RGBA8,
    type: pc.TEXTURETYPE_RGBE,
    projection: pc.TEXTUREPROJECTION_EQUIRECT,
    mipmaps: false,
    minFilter: pc.FILTER_NEAREST,
    magFilter: pc.FILTER_NEAREST,
    addressU: pc.ADDRESS_REPEAT,
    addressV: pc.ADDRESS_CLAMP_TO_EDGE,
    levels: [ambientSky(soft.data, soft.width, soft.height, ambient)],
  });
  const lighting = pc.EnvLighting.generateLightingSource(ambientSrc, { size: 128 });
  ambientSrc.destroy();
  const atlas = pc.EnvLighting.generateAtlas(lighting, { size: 512 });
  lighting.destroy();
  equirect.destroy();
  return { skybox, envAtlas: atlas };
}

/** Sky clamp for ambient: the sun itself comes from the directional light. */
const SKY_CLAMP = 1.2;
/** For the photographed sky: overall gain, bounce from desert ground below the horizon (linear radiance), and muted blue, as shade in a dusty street is nearly neutral. */
const DAYLIGHT: Ambient = { gain: 3, fill: [0, 0, 0], ground: [0.6, 0.55, 0.49], mute: 0.55 };

/**
 * Copy of the sky for image-based ambient light. The HDR's sun disc is
 * clamped (otherwise faces turned from it get ~5% of the light and render
 * near-black, and its position disagrees with the scene's sun light), and
 * the lower hemisphere becomes light from the ground: warm sand unless the theme says otherwise.
 */
export function ambientSky(src: Uint8Array, width: number, height: number, { gain, fill, ground, mute }: Ambient = DAYLIGHT): Uint8Array {
  const out = new Uint8Array(src.length);
  const horizon = height / 2;
  for (let y = 0; y < height; y++) {
    const below = y >= horizon;
    // Blend sky to ground across a band at the horizon.
    const t = Math.min(1, Math.max(0, (y - horizon + height * 0.03) / (height * 0.06)));
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, e = src[i + 3];
      const f = e ? 2 ** (e - 136) : 0;
      let r = src[i] * f, g = src[i + 1] * f, b = src[i + 2] * f;
      const m = Math.max(r, g, b);
      if (m > SKY_CLAMP) { const k = SKY_CLAMP / m; r *= k; g *= k; b *= k; }
      const l = (r + g + b) / 3;
      r += (l - r) * mute; g += (l - g) * mute; b += (l - b) * mute;
      r = r * gain + fill[0]; g = g * gain + fill[1]; b = b * gain + fill[2];
      if (below || t > 0) {
        r = r * (1 - t) + ground[0] * t;
        g = g * (1 - t) + ground[1] * t;
        b = b * (1 - t) + ground[2] * t;
      }
      encodeRgbe(r, g, b, out, i);
    }
  }
  return out;
}

function encodeRgbe(r: number, g: number, b: number, out: Uint8Array, i: number): void {
  const m = Math.max(r, g, b);
  if (m < 1e-32) { out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0; return; }
  const e = Math.ceil(Math.log2(m));
  const s = 256 / 2 ** e;
  out[i] = Math.min(255, Math.floor(r * s));
  out[i + 1] = Math.min(255, Math.floor(g * s));
  out[i + 2] = Math.min(255, Math.floor(b * s));
  out[i + 3] = e + 128;
}

/** Minimal Radiance RGBE (.hdr) parser: new-style RLE scanlines, top-down (-Y +X). */
export function parseHdr(buf: Uint8Array): { width: number; height: number; data: Uint8Array } {
  let pos = 0;
  const line = () => {
    let s = '';
    while (pos < buf.length && buf[pos] !== 0x0a) s += String.fromCharCode(buf[pos++]);
    pos++;
    return s;
  };
  if (!line().startsWith('#?')) throw new Error('not a Radiance HDR file');
  for (let l = line(); l !== ''; l = line()) {
    if (l.startsWith('FORMAT') && !l.includes('32-bit_rle_rgbe')) throw new Error(`unsupported HDR format ${l}`);
  }
  const m = /-Y (\d+) \+X (\d+)/.exec(line());
  if (!m) throw new Error('unsupported HDR orientation');
  const height = Number(m[1]), width = Number(m[2]);
  const data = new Uint8Array(width * height * 4);
  const scan = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    if (buf[pos] !== 2 || buf[pos + 1] !== 2 || ((buf[pos + 2] << 8) | buf[pos + 3]) !== width) {
      // Flat (uncompressed) scanline.
      data.set(buf.subarray(pos, pos + width * 4), y * width * 4);
      pos += width * 4;
      continue;
    }
    pos += 4;
    for (let ch = 0; ch < 4; ch++) {
      let x = 0;
      while (x < width) {
        let count = buf[pos++];
        if (count > 128) {
          count -= 128;
          const v = buf[pos++];
          for (let i = 0; i < count; i++) scan[(x++) * 4 + ch] = v;
        } else {
          for (let i = 0; i < count; i++) scan[(x++) * 4 + ch] = buf[pos++];
        }
      }
    }
    data.set(scan, y * width * 4);
  }
  return { width, height, data };
}
