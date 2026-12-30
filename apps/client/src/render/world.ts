import * as pc from 'playcanvas';
import type { MapDef } from '@sandline/shared/map/types.ts';
import { CollisionWorld } from '@sandline/shared/physics/world.ts';
import { buildDecor } from './decor.ts';
import { createDevMaterials } from './dev-materials.ts';
import { LightGrid, setGridSun } from './light-grid.ts';
import { Lightmap } from './lightmap.ts';
import { buildMapEntity } from './map-mesh.ts';
import { freeTexture, loadPbrMaterials, MATERIAL_SPECS } from './pbr-materials.ts';
import { type Lite, setLite } from './lite.ts';
import { freeProps, loadProps } from './props.ts';
import { makeSun, setFog } from './scene-setup.ts';
import { loadSky, makeSky, type Sky } from './sky.ts';
import { paintSky, type SkyArt } from './sky-art.ts';
import { compressDrawn, dropCopies, MAPS } from './textures.ts';
import { themeOf } from './themes.ts';

/** Rows of each painted sky: stars need many, clouds do not. */
const SKY_SIZE: Record<SkyArt, number> = { temple: 768, polar: 1024, office: 256 };

/** A map as it stands in the scene. */
export interface World {
  map: MapDef;
  physics: CollisionWorld;
  root: pc.Entity;
  sun: pc.Entity;
  sky: Sky | null;
  /** Everything on the graphics card that was made for this map, apart from its models. Pictures may be shared with other maps. */
  materials: Set<pc.StandardMaterial>;
  textures: Set<pc.Texture>;
  /** Light on people and things that move. */
  grid: LightGrid;
  /** Whether the sun reaches a point. */
  sunAt(x: number, y: number, z: number): boolean;
}

/**
 * Loads maps when they are needed. Only the one on screen is kept; the one before it is freed as soon as the next is
 * there. Pictures are shared between maps, materials are not, because each map's materials carry its own baked light.
 */
export class Worlds {
  current: World | null = null;
  private readonly loaded = new Map<string, Promise<World>>();
  /** Finished maps, the latest one shown last. */
  private recent: World[] = [];
  private loading = 0;
  private readonly skies = new Map<SkyArt | 'photo', Promise<Sky | null>>();
  private readonly app: pc.AppBase;
  private readonly assets: string;
  /** Layers the sun shines on. */
  layers: number[] = [pc.LAYERID_WORLD];

  /** Plain shading on every map, now and later. */
  private lite: Lite = 0;
  setLite(level: Lite): void { this.lite = level; if (this.current) setLite(this.current.root, level); }

  constructor(app: pc.AppBase, assets: string) { this.app = app; this.assets = assets; }

  has(map: MapDef): boolean { return this.loaded.has(map.name); }

  async show(map: MapDef, progress: (k: number) => void): Promise<World> {
    let w = this.loaded.get(map.name);
    if (!w) {
      this.leave();
      this.loaded.set(map.name, (w = this.load(map, progress)));
      w.catch(() => this.loaded.delete(map.name));
    }
    return this.use(await w);
  }

  /** Take the map off the graphics card before another one is loaded: a card with little memory can be lost over two at once. The sky stays, since people and guns are lit by it. */
  private leave(): void {
    const old = this.current;
    if (!old || this.loading) return;
    this.current = null;
    this.recent = this.recent.filter((w) => w !== old);
    this.left = old.sky;
    this.free(old, true);
  }
  /** Sky of the map that was left. */
  private left: Sky | null = null;

  private use(w: World): World {
    this.recent = [...this.recent.filter((x) => x !== w), w];
    if (this.current && this.current !== w) this.current.root.enabled = this.current.sun.enabled = false;
    w.root.enabled = w.sun.enabled = true;
    setLite(w.root, this.lite);
    w.sun.light!.layers = this.layers;
    setFog(this.app, w.map);
    setGridSun(this.app.graphicsDevice, w.grid);
    if (w.sky) { this.app.scene.envAtlas = w.sky.envAtlas; this.app.scene.skybox = w.sky.skybox; this.app.scene.skyboxMip = 0; }
    this.current = w;
    if (this.left && this.left !== w.sky && !this.recent.some((k) => k.sky === this.left)) { this.left.skybox.destroy(); this.left.envAtlas.destroy(); }
    this.left = null;
    // A map that is loading may be about to use the same pictures.
    while (this.recent.length > 1 && !this.loading) this.free(this.recent.shift()!);
    return w;
  }

  /** Call once the map has been drawn from every side. */
  trim(): void { if (this.current) dropCopies(this.current.root, this.current.textures); }

  private free(w: World, keepSky = false): void {
    const kept = this.recent;
    this.loaded.delete(w.map.name);
    w.root.destroy();
    w.sun.destroy();
    for (const m of w.materials) m.destroy();
    for (const t of w.textures) if (!kept.some((k) => k.textures.has(t))) freeTexture(t);
    freeProps(this.app, this.assets, w.map.props ?? [], kept.flatMap((k) => k.map.props ?? []));
    if (w.sky && !kept.some((k) => k.sky === w.sky)) {
      this.skies.delete(themeOf(w.map).skyArt ?? 'photo');
      if (!keepSky) { w.sky.skybox.destroy(); w.sky.envAtlas.destroy(); }
    }
  }

  private sky(map: MapDef): Promise<Sky | null> {
    const look = themeOf(map), { skyArt, ambient } = look, key = skyArt ?? 'photo';
    const paint = (art: SkyArt, height: number) => ({ width: height * 2, height, data: paintSky(art, height * 2, height) });
    let s = this.skies.get(key);
    if (!s) this.skies.set(key, (s = skyArt ? Promise.resolve(makeSky(this.app, paint(skyArt, SKY_SIZE[skyArt]), paint(skyArt, 128), ambient, look.indoor ? 64 : 1024)) : loadSky(this.app, `${this.assets}/sky/sky.hdr`).catch((e) => { console.warn('[sky] falling back to flat sky', e); this.skies.delete(key); return null; })));
    return s;
  }

  private async load(map: MapDef, progress: (k: number) => void): Promise<World> {
    this.loading++;
    try { return await this.build(map, progress); } finally { this.loading--; }
  }

  private async build(map: MapDef, progress: (k: number) => void): Promise<World> {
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
    const look = themeOf(map), grid = new LightGrid(map.sunDir, look.sunColor, look.sunPower);
    await Promise.all([light.load(device, `${assets}/light/${map.name}.lm`, physics, sun.light!), grid.load(`${assets}/light/${map.name}.lp`, light.key())]);
    const own = new Set(materials.values()), textures = new Set<pc.Texture>();
    for (const r of root.findComponents('render') as pc.RenderComponent[]) for (const mi of r.meshInstances) own.add(mi.material as pc.StandardMaterial);
    await compressDrawn(device, own);
    for (const m of own) for (const k of [...MAPS, 'lightMap'] as const) { const t = m[k] as pc.Texture | null; if (t) textures.add(t); }
    const sunAt = (x: number, y: number, z: number) => light.reaches(physics, x, y, z);
    progress(0.9);
    if (map.props?.length) root.addChild(await loadProps(app, assets, map.props, grid, sunAt));
    light.release();
    app.root.addChild(root);
    app.root.addChild(sun);
    progress(1);
    return { map, physics, root, sun, sky: await sky, materials: own, textures, grid, sunAt };
  }
}
