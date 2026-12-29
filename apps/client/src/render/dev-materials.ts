import * as pc from 'playcanvas';

/**
 * Procedural "dev" materials for blockout geometry. They carry a 64-unit grid
 * so speed and distance are readable while tuning movement. Final art (PBR
 * texture sets authored in Blender) replaces these per material key.
 */
interface DevMatSpec {
  base: [number, number, number];
  line: [number, number, number];
  noise: number;
  /** Grid lines per texture (texture spans 128 units). */
  grid: number;
  gloss: number;
}

const SPECS: Record<string, DevMatSpec> = {
  floor: { base: [176, 152, 116], line: [140, 118, 88], noise: 10, grid: 2, gloss: 0.15 },
  wall: { base: [196, 178, 148], line: [170, 152, 124], noise: 8, grid: 1, gloss: 0.1 },
  concrete: { base: [150, 148, 142], line: [118, 116, 110], noise: 12, grid: 2, gloss: 0.12 },
  trim: { base: [112, 96, 78], line: [84, 70, 56], noise: 8, grid: 4, gloss: 0.2 },
  crate: { base: [150, 108, 62], line: [96, 66, 36], noise: 14, grid: 4, gloss: 0.18 },
  metal: { base: [92, 100, 108], line: [64, 70, 76], noise: 6, grid: 4, gloss: 0.45 },
};

export const TEXTURE_WORLD_SIZE = 128;

export function createDevMaterials(device: pc.GraphicsDevice): Map<string, pc.StandardMaterial> {
  const out = new Map<string, pc.StandardMaterial>();
  for (const [key, spec] of Object.entries(SPECS)) {
    const tex = new pc.Texture(device, {
      name: `dev_${key}`,
      width: 256,
      height: 256,
      format: pc.PIXELFORMAT_SRGBA8,
      mipmaps: true,
      minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
      magFilter: pc.FILTER_LINEAR,
      addressU: pc.ADDRESS_REPEAT,
      addressV: pc.ADDRESS_REPEAT,
      anisotropy: 8,
    });
    tex.setSource(paint(spec));

    const m = new pc.StandardMaterial();
    m.name = key;
    m.diffuseMap = tex;
    m.gloss = spec.gloss;
    m.metalness = 0;
    m.useMetalness = true;
    m.update();
    out.set(key, m);
  }
  return out;
}

function paint(spec: DevMatSpec): HTMLCanvasElement {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  const step = size / spec.grid;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = (hash(x, y) - 0.5) * spec.noise + (hash(x >> 3, y >> 3) - 0.5) * spec.noise;
      const onLine = x % step < 2 || y % step < 2;
      const col = onLine ? spec.line : spec.base;
      const i = (y * size + x) * 4;
      img.data[i] = clamp(col[0] + n);
      img.data[i + 1] = clamp(col[1] + n);
      img.data[i + 2] = clamp(col[2] + n);
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

function hash(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
