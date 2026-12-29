import * as pc from 'playcanvas';
import type { MapDef } from '@sandline/shared/map/types.ts';
import { CollisionWorld } from '@sandline/shared/physics/world.ts';
import { buildDecor } from './decor.ts';
import { createDevMaterials } from './dev-materials.ts';
import { Lightmap } from './lightmap.ts';
import { buildMapEntity } from './map-mesh.ts';
import { loadPbrMaterials, MATERIAL_SPECS } from './pbr-materials.ts';
import { setLite } from './lite.ts';
import { loadProps } from './props.ts';
import { makeSun, setFog } from './scene-setup.ts';
import { loadSky, makeSky, type Sky } from './sky.ts';
import { paintSky, type SkyArt } from './sky-art.ts';
import { themeOf } from './themes.ts';

/** Rows of each painted sky: stars need many, clouds do not. */
const SKY_SIZE: Record<SkyArt, number> = { neon: 640, temple: 768, moon: 2048, polar: 1024 };

/** A map as it stands in the scene. */
export interface World {
  map: MapDef;
  physics: CollisionWorld;
  root: pc.Entity;
  sun: pc.Entity;
  sky: Sky | null;
  /** Whether the sun reaches a point. */
  sunAt(x: number, y: number, z: number): boolean;
}

/**
 * Loads maps when they are first needed and keeps them: switching back is instant. One is shown at a time. Pictures are
 * shared between maps, materials are not, because each map's materials carry its own baked light.
 */
export class Worlds {
  current: World | null = null;
  private readonly loaded = new Map<string, Promise<World>>();
  private readonly skies = new Map<SkyArt | 'photo', Promise<Sky | null>>();
  private readonly app: pc.AppBase;
  private readonly assets: string;
  /** Layers the sun shines on. */
  layers: number[] = [pc.LAYERID_WORLD];

  /** Plain shading on every map, now and later. */
  private lite = false;
  setLite(on: boolean): void { this.lite = on; if (this.current) setLite(this.current.root, on); }

  constructor(app: pc.AppBase, assets: string) { this.app = app; this.assets = assets; }

  has(map: MapDef): boolean { return this.loaded.has(map.name); }

  async show(map: MapDef, progress: (k: number) => void): Promise<World> {
    let w = this.loaded.get(map.name);
    if (!w) {
      this.loaded.set(map.name, (w = this.load(map, progress)));
      w.catch(() => this.loaded.delete(map.name));
    }
    return this.use(await w);
  }

  private use(w: World): World {
    if (this.current && this.current !== w) this.current.root.enabled = this.current.sun.enabled = false;
    w.root.enabled = w.sun.enabled = true;
    setLite(w.root, this.lite);
    w.sun.light!.layers = this.layers;
    setFog(this.app, w.map);
    if (w.sky) { this.app.scene.envAtlas = w.sky.envAtlas; this.app.scene.skybox = w.sky.skybox; this.app.scene.skyboxMip = 0; }
    return (this.current = w);
  }

  private sky(map: MapDef): Promise<Sky | null> {
    const { skyArt, ambient } = themeOf(map), key = skyArt ?? 'photo';
    const paint = (art: SkyArt, height: number) => ({ width: height * 2, height, data: paintSky(art, height * 2, height) });
    let s = this.skies.get(key);
    if (!s) this.skies.set(key, (s = skyArt ? Promise.resolve(makeSky(this.app, paint(skyArt, SKY_SIZE[skyArt]), paint(skyArt, 128), ambient)) : loadSky(this.app, `${this.assets}/sky/sky.hdr`).catch((e) => { console.warn('[sky] falling back to flat sky', e); this.skies.delete(key); return null; })));
    return s;
  }

  private async load(map: MapDef, progress: (k: number) => void): Promise<World> {
    const { app, assets } = this, device = app.graphicsDevice;
    const sky = this.sky(map), light = new Lightmap(map.sunDir), physics = new CollisionWorld(map.brushes), used = new Set<string>();
    const scale = (k: string) => { used.add(k); return MATERIAL_SPECS[k]?.scale ?? 128; };
    // Building the shapes also tells which materials the map needs.
    const meshes = [buildMapEntity(app, map, scale, light), buildDecor(app, map, scale, light)];
    light.pack();
    let materials: Map<string, pc.StandardMaterial>;
    try {
      // Cloth has its weave from the fabric set.
      materials = await loadPbrMaterials(device, assets, [...used, 'fabric'].filter((k) => MATERIAL_SPECS[k]), (d, t) => progress((d / t) * 0.8));
    } catch (e) {
      console.warn('[assets] PBR textures failed, using plain materials', e);
      materials = new Map();
    }
    if (!materials.size || [...used].some((k) => !materials.has(k))) for (const [k, v] of createDevMaterials(device)) if (!materials.has(k)) materials.set(k, v);

    const root = new pc.Entity(`world:${map.name}`), sun = makeSun(map);
    root.enabled = sun.enabled = false;
    for (const make of meshes) root.addChild(make(materials));
    await light.load(device, `${assets}/light/${map.name}.lm`, physics, sun.light!);
    const sunAt = (x: number, y: number, z: number) => light.reaches(physics, x, y, z);
    progress(0.9);
    if (map.props?.length) root.addChild(await loadProps(app, assets, map.props, sunAt));
    app.root.addChild(root);
    app.root.addChild(sun);
    progress(1);
    return { map, physics, root, sun, sky: await sky, sunAt };
  }
}
