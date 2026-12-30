import * as pc from 'playcanvas';
import { gridLit } from './light-grid.ts';
import { compressModel } from './textures.ts';
import type { WeaponId } from '@sandline/shared/weapons/defs.ts';

type V3 = readonly [number, number, number];

/** Animation anchors in weapon space: inches, origin at the trigger-hand grip, muzzle -Z, up +Y. */
export interface WeaponMeta {
  muzzle: V3;
  /** Where the support hand holds. Absent: one-handed. */
  hold?: V3;
  /** Support hand on the magazine, and on the bolt / slide / charging handle. */
  mag?: V3;
  rack?: V3;
  /** Bolt travel along +Z when cycling, inches. */
  travel?: number;
  eject?: V3;
  /** Model rotation relative to the hand, for things that are not pistol-gripped. */
  rot?: V3;
  offset?: V3;
  /** Rotation and offset for the first-person model, where it differs. */
  view?: { rot: readonly number[]; offset: readonly number[] };
}

export const WEAPON_META: Record<WeaponId, WeaponMeta> = {
  ak47: { muzzle: [0, 2.5, -24.1], hold: [0, 1.6, -11.8], mag: [0, -2.4, -6.8], rack: [1.5, 3.3, -5.4], travel: 2.6, eject: [0.8, 3.2, -4.5] },
  m4a1: { muzzle: [0, 3.4, -24.4], hold: [0, 2.6, -10.6], mag: [0, -1.4, -5.4], rack: [0, 4.3, 0.2], travel: 2.2, eject: [0.7, 3.5, -5] },
  awp: { muzzle: [0, 3, -34.2], hold: [0, 1.4, -13.4], mag: [0, -1.8, -6.2], rack: [2.4, 2.2, -2.4], travel: 3.4, eject: [0.8, 3.2, -5] },
  mp5: { muzzle: [0, 4.5, -14.1], hold: [0, 3.2, -9.8], mag: [0, -1.6, -7.8], rack: [-1, 5.4, -9], eject: [0.8, 4, -4] },
  glock: { muzzle: [0, 2.25, -6], hold: [-0.5, -0.5, -0.3], mag: [0, -3, 0.6], rack: [0, 2.6, 0.6], travel: 1.3, eject: [0.5, 2.6, -1.6] },
  usp: { muzzle: [0, 2.2, -6.2], hold: [-0.5, -0.5, -0.3], mag: [0, -3, 0.6], rack: [0, 2.4, 0.6], travel: 1.3, eject: [0.5, 2.4, -1.6] },
  deagle: { muzzle: [0, 2.6, -8.1], hold: [-0.5, -0.5, -0.3], mag: [0, -3, 0.6], rack: [0, 2.8, 0.6], travel: 1.7, eject: [0.6, 2.8, -2.4] },
  knife: { muzzle: [0, 0, -9], rot: [62, 0, 0], offset: [0, 0, 0] },
  he: { muzzle: [0, 0, 0], offset: [0, 0.6, -0.4] },
  flash: { muzzle: [0, 0, 0], offset: [0, 0.6, -0.4] },
  smoke: { muzzle: [0, 0, 0], rot: [-54.7, 150, 54.7], offset: [0, 0.5, -0.4] },
  c4: { muzzle: [0, 0, 0], hold: [-5, 0, -1.5], rot: [35, 90, 0], offset: [-2.6, 0.6, -2.4], view: { rot: [-90, -62, 90], offset: [0, 0, 0] } },
};

const TINT: Partial<Record<WeaponId, number>> = { m4a1: 0.5, mp5: 2.6, usp: 1.3 };

export interface WeaponModel { id: WeaponId; root: pc.Entity; mag: pc.Entity | null; bolt: pc.Entity | null; meta: WeaponMeta }

/** Loads each weapon once and hands out instances for hands, holsters and the ground. */
export class WeaponLibrary {
  private readonly res = new Map<WeaponId, pc.ContainerResource>();

  static async load(app: pc.AppBase, base: string, progress: (done: number, total: number) => void): Promise<WeaponLibrary> {
    const lib = new WeaponLibrary(), ids = Object.keys(WEAPON_META) as WeaponId[];
    let done = 0;
    await Promise.all(ids.map(async (id) => {
      lib.res.set(id, await loadContainer(app, `${base}/weapons/${id}.glb`));
      lib.tune(app.graphicsDevice, id);
      progress(++done, ids.length);
    }));
    return lib;
  }

  /** The models come from different artists: bring their finishes into one range. */
  private tune(device: pc.GraphicsDevice, id: WeaponId): void {
    const mats = (this.res.get(id) as unknown as { materials: pc.Asset[] }).materials.map((a) => a.resource as pc.StandardMaterial);
    const k = TINT[id];
    for (const m of mats) {
      if (k) m.diffuse = new pc.Color(m.diffuse.r * k, m.diffuse.g * k, m.diffuse.b * k);
      if (id === 'awp' && !m.diffuseMap) { m.diffuse = new pc.Color(0.01, 0.015, 0.03); m.gloss = 0.95; } // scope glass
      gridLit(device, m);
      for (const [lang, grey] of [[pc.SHADERLANGUAGE_GLSL, STEEL_GLSL], [pc.SHADERLANGUAGE_WGSL, STEEL_WGSL]] as const) {
        const from = pc.ShaderChunks.get(device, lang).get('diffusePS'), end = from.lastIndexOf('}');
        m.getShaderChunks(lang).set('diffusePS', from.slice(0, end) + grey + from.slice(end));
      }
      m.update();
    }
  }

  create(id: WeaponId, layers?: number[]): WeaponModel {
    const meta = WEAPON_META[id];
    const root = new pc.Entity(`weapon:${id}`);
    const inst = this.res.get(id)!.instantiateRenderEntity({ castShadows: false, receiveShadows: false });
    if (layers) for (const r of inst.findComponents('render') as pc.RenderComponent[]) r.layers = layers;
    const { rot, offset } = (layers && meta.view) || meta;
    if (rot) inst.setLocalEulerAngles(...(rot as [number, number, number]));
    if (offset) inst.setLocalPosition(...(offset as [number, number, number]));
    root.addChild(inst);
    const find = (n: string) => (inst.name === n ? inst : (inst.findByName(n) as pc.Entity | null));
    return { id, root, mag: find('mag'), bolt: find('bolt'), meta };
  }
}

/** Some of the textures show steel as navy blue: take the blue out of what is more blue than anything else. */
const STEEL_GLSL = `
	float cold = dAlbedo.b - max(dAlbedo.r, dAlbedo.g);
	dAlbedo = mix(dAlbedo, vec3(dot(dAlbedo, vec3(0.3, 0.5, 0.2)) * 1.15), clamp(cold / (dAlbedo.b + 0.001) * 4.0, 0.0, 0.85));
`;
const STEEL_WGSL = `
	let cold = dAlbedo.b - max(dAlbedo.r, dAlbedo.g);
	dAlbedo = mix(dAlbedo, vec3f(dot(dAlbedo, vec3f(0.3, 0.5, 0.2)) * 1.15), clamp(cold / (dAlbedo.b + 0.001) * 4.0, 0.0, 0.85));
`;

/** `dress` may change the materials first: pictures it takes off are never prepared. */
export function loadContainer(app: pc.AppBase, url: string, dress?: (m: pc.StandardMaterial) => void): Promise<pc.ContainerResource> {
  return new Promise((resolve, reject) => {
    app.assets.loadFromUrl(url, 'container', (err, asset) => {
      if (err || !asset) return reject(new Error(`${url}: ${String(err)}`));
      const res = asset.resource as pc.ContainerResource;
      if (dress) for (const a of (res as unknown as { materials: pc.Asset[] }).materials) dress(a.resource as pc.StandardMaterial);
      compressModel(app.graphicsDevice, res).then(() => resolve(res), reject);
    });
  });
}
