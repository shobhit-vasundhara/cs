import * as pc from 'playcanvas';
import type { TexKind } from './bc.ts';
import { loadTexture } from './textures.ts';

/**
 * PBR material set for map surfaces. Textures are CC0 photo-scanned sets
 * (Poly Haven, see public/assets/LICENSES.md): albedo (sRGB), OpenGL normal,
 * and ARM (R = AO, G = roughness, B = metalness).
 */
interface MatSpec {
  /** Texture folder, when it is not the material's own name. */
  from?: string;
  /** Colour picture within the folder, when it is not `diff`. */
  paint?: string;
  /** Folder of the colour picture alone, when it is not `from`. */
  colorFrom?: string;
  /** World units covered by one texture repeat. */
  scale: number;
  bumpiness: number;
  tint?: [number, number, number];
}

export const MATERIAL_SPECS: Record<string, MatSpec> = {
  ground: { scale: 256, bumpiness: 1.2, tint: [1.05, 1.0, 0.95] },
  clay: { from: 'plaster', scale: 256, bumpiness: 1.0, tint: [1.02, 1.0, 1.0] },
  door: { scale: 64, bumpiness: 1.0, tint: [0.62, 0.78, 0.95] },
  doorpaint: { scale: 64, bumpiness: 1.0, tint: [1.4, 1.5, 1.7] },
  sand: { scale: 288, bumpiness: 1.4, tint: [1.32, 1.27, 1.2] },
  crate: { from: 'door', scale: 72, bumpiness: 1.0, tint: [1.0, 1.2, 1.35] },
  plaster: { scale: 224, bumpiness: 0.8, tint: [0.95, 0.95, 0.97] },
  stonewall: { scale: 288, bumpiness: 1.3, tint: [0.9, 0.98, 1.15] },
  sandstone: { scale: 256, bumpiness: 1.2, tint: [1.12, 1.02, 0.94] },
  paving: { scale: 192, bumpiness: 1.2, tint: [1.65, 1.52, 1.4] },
  wood: { scale: 64, bumpiness: 0.8, tint: [1.25, 1.1, 0.95] },
  metal: { scale: 96, bumpiness: 0.6 },
  concrete: { scale: 128, bumpiness: 0.8 },
  trim: { from: 'clay', scale: 96, bumpiness: 0.8, tint: [0.82, 0.76, 0.66] },
  fabric: { scale: 32, bumpiness: 1.0 }, // awnings
  // Steelworks
  brick: { from: 'trim', colorFrom: 'brick', scale: 88, bumpiness: 1.1 },
  whitebrick: { from: 'trim', scale: 88, bumpiness: 1.0, tint: [0.74, 0.8, 0.84] },
  cwall: { from: 'concrete', scale: 256, bumpiness: 1.0, tint: [1.75, 1.72, 1.66] },
  cfloor: { from: 'concrete', scale: 224, bumpiness: 1.0, tint: [1.35, 1.33, 1.3] },
  asphalt: { scale: 224, bumpiness: 1.0 },
  cladding: { from: 'corrugated', scale: 256, bumpiness: 1.0, tint: [0.92, 0.95, 0.98] },
  roofing: { from: 'corrugated', scale: 256, bumpiness: 1.0, tint: [0.62, 0.64, 0.66] },
  blue: { from: 'corrugated', paint: 'blue', scale: 224, bumpiness: 1.0 },
  red: { from: 'corrugated', paint: 'red', scale: 224, bumpiness: 1.0 },
  green: { from: 'corrugated', paint: 'green', scale: 224, bumpiness: 1.0 },
  rust: { from: 'gunmetal', scale: 160, bumpiness: 1.0, tint: [1.1, 0.98, 0.9] },
  steel: { from: 'gunmetal', scale: 96, bumpiness: 0.5, tint: [0.85, 1.0, 1.12] },
  batten: { from: 'door', scale: 48, bumpiness: 1.0, tint: [1.15, 1.38, 1.56] },
  plate: { from: 'metal', scale: 96, bumpiness: 0.6, tint: [1.35, 1.28, 1.5] },
  dado: { from: 'trim', scale: 88, bumpiness: 0.8, tint: [0.24, 0.36, 0.33] },
  yellow: { from: 'concrete', scale: 64, bumpiness: 0.6, tint: [2.1, 1.35, 0.2] },
  blueframe: { from: 'concrete', scale: 96, bumpiness: 0.6, tint: [0.3, 0.62, 1.05] },
  redframe: { from: 'concrete', scale: 96, bumpiness: 0.6, tint: [1.25, 0.32, 0.24] },
  greenframe: { from: 'concrete', scale: 96, bumpiness: 0.6, tint: [0.42, 0.8, 0.55] },
  // Neon
  street: { scale: 288, bumpiness: 1.0, tint: [1.05, 1.05, 1.1] },
  slab: { from: 'concrete', scale: 192, bumpiness: 0.9, tint: [0.78, 0.8, 0.9] },
  tile: { scale: 128, bumpiness: 1.0, tint: [1.5, 1.45, 1.45] },
  shutter: { scale: 200, bumpiness: 1.0 },
  darkwall: { from: 'concrete', scale: 224, bumpiness: 1.0, tint: [0.9, 0.9, 1.02] },
  box: { scale: 72, bumpiness: 1.0 },
  // Temple
  ruin: { scale: 288, bumpiness: 1.2 },
  glyph: { scale: 256, bumpiness: 1.2 },
  idol: { from: 'glyph', scale: 128, bumpiness: 1.2, tint: [1.12, 1.08, 1.0] },
  flag: { scale: 288, bumpiness: 1.1 },
  jungle: { scale: 256, bumpiness: 1.2 },
  moss: { from: 'jungle', scale: 160, bumpiness: 1.2, tint: [1.0, 1.15, 0.9] },
  // Moonbase
  panel: { scale: 256, bumpiness: 0.9 },
  hull: { from: 'concrete', scale: 128, bumpiness: 0.4, tint: [0.82, 0.86, 0.95] },
  deck: { scale: 224, bumpiness: 0.9 },
  regolith: { scale: 384, bumpiness: 1.1 },
  case: { scale: 72, bumpiness: 1.0 },
  pod: { from: 'panel', scale: 160, bumpiness: 0.9, tint: [1.1, 1.08, 1.02] },
  podframe: { from: 'concrete', scale: 96, bumpiness: 0.5, tint: [2.2, 0.75, 0.14] },
  tank: { from: 'panel', scale: 192, bumpiness: 0.9, tint: [0.5, 0.78, 1.1] },
  tankframe: { from: 'concrete', scale: 96, bumpiness: 0.5, tint: [0.2, 0.62, 1.1] },
  // Office
  marble: { scale: 384, bumpiness: 0.6 },
  carpet: { scale: 192, bumpiness: 1.0 },
  wallwhite: { from: 'paint', scale: 256, bumpiness: 0.5, tint: [1.02, 1.0, 0.95] },
  walltan: { from: 'paint', scale: 256, bumpiness: 0.5, tint: [0.72, 0.6, 0.48] },
  ceiltan: { from: 'paint', scale: 256, bumpiness: 0.4, tint: [0.78, 0.67, 0.55] },
  slatwood: { scale: 160, bumpiness: 0.8 },
  teak: { scale: 72, bumpiness: 0.8 },
  terrazzo: { scale: 72, bumpiness: 0.4 },
  // Polar
  snow: { scale: 320, bumpiness: 1.0 },
  iceroad: { scale: 320, bumpiness: 1.0 },
  ice: { scale: 96, bumpiness: 0.8 },
  frostbrick: { from: 'trim', colorFrom: 'brick', paint: 'frost', scale: 176, bumpiness: 1.1 },
  frostclad: { from: 'corrugated', scale: 256, bumpiness: 1.0, tint: [1.0, 1.18, 1.36] },
};

const files = new Map<string, Promise<pc.Texture>>();

/** Free a picture of the sets. It is loaded again when a map needs it. */
export function freeTexture(t: pc.Texture): void { files.delete(t.name); t.destroy(); }

/** Load the materials named in `keys`. Several share a texture set: each file is loaded once, also across maps. */
export async function loadPbrMaterials(
  device: pc.GraphicsDevice,
  base: string,
  keys: string[],
  onProgress: (done: number, total: number) => void,
): Promise<Map<string, pc.StandardMaterial>> {
  const total = keys.length * 3;
  let done = 0;
  const load = async (url: string, kind: TexKind) => {
    let file = files.get(url);
    if (!file) { files.set(url, (file = loadTexture(device, url, kind))); file.catch(() => files.delete(url)); }
    const tex = await file;
    onProgress(++done, total);
    return tex;
  };
  const out = new Map<string, pc.StandardMaterial>();
  await Promise.all(keys.map(async (key) => {
    const { from, colorFrom, paint = 'diff' } = MATERIAL_SPECS[key], dir = from ?? key;
    const [diff, nor, arm] = await Promise.all([
      load(`${base}/textures/${colorFrom ?? dir}/${paint}.jpg`, 'color'),
      load(`${base}/textures/${dir}/nor.jpg`, 'normal'),
      load(`${base}/textures/${dir}/arm.jpg`, 'data'),
    ]);
    const spec = MATERIAL_SPECS[key];
    const m = new pc.StandardMaterial();
    m.name = key;
    m.diffuseMap = diff;
    if (spec.tint) m.diffuse = new pc.Color(...spec.tint);
    m.normalMap = nor;
    m.bumpiness = spec.bumpiness;
    m.aoMap = arm;
    m.aoMapChannel = 'r';
    m.glossMap = arm;
    m.glossMapChannel = 'g';
    m.glossInvert = true; // roughness -> gloss
    m.gloss = 1;
    m.useMetalness = true;
    // Only true metals read the ARM metalness channel; some non-metal scans
    // carry stray values there, which turns wood or stone black in shade.
    if (key === 'metal') {
      m.metalnessMap = arm;
      m.metalnessMapChannel = 'b';
      m.metalness = 1;
    } else {
      m.metalness = 0;
    }
    m.update();
    out.set(key, m);
  }));
  return out;
}
