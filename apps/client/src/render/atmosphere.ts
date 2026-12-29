import * as pc from 'playcanvas';
import { pinUnlit } from './lightmap.ts';
import type { Theme } from './themes.ts';
import { Weather } from './weather.ts';
import type { CollisionWorld } from '@sandline/shared/physics/world.ts';

const SMOKE = new pc.Color(0.4, 0.4, 0.39);

/** Haze in the distance, weather, and grey-out inside smoke. */
export class Atmosphere {
  private readonly app: pc.AppBase;
  private readonly camera: pc.Entity;
  private readonly dome = new pc.Entity('smoke-dome');
  private readonly mat = new pc.StandardMaterial();
  private readonly color = new pc.Color();
  private last = -1;
  private look: Theme;
  readonly weather: Weather;
  private at = performance.now();

  constructor(app: pc.AppBase, camera: pc.Entity, look: Theme) {
    this.app = app;
    this.look = look;
    this.weather = new Weather(app);
    this.camera = camera;
    // The skybox ignores fog, so a shell around the camera hides it instead.
    const m = this.mat;
    m.diffuse = new pc.Color(0, 0, 0);
    m.useLighting = false;
    pinUnlit(m);
    m.useFog = false;
    m.useSkybox = false;
    m.blendType = pc.BLEND_NORMAL;
    m.depthWrite = false;
    m.cull = pc.CULLFACE_NONE;
    this.dome.addComponent('render', { type: 'sphere', material: m, castShadows: false, receiveShadows: false });
    this.dome.setLocalScale(20000, 20000, 20000);
    (this.dome.render as pc.RenderComponent).meshInstances[0].cull = false;
    (this.dome.render as pc.RenderComponent).meshInstances[0].drawBucket = 250;
    this.dome.enabled = false;
    app.root.addChild(this.dome);
  }

  setTheme(look: Theme, world: CollisionWorld): void { this.look = look; this.last = -1; this.weather.set(look.weather ?? null, world); }

  /** `smoke`: 0 to 1, how deep the eye is inside a smoke cloud. */
  update(smoke: number): void {
    this.dome.setPosition(this.camera.getPosition());
    const now = performance.now();
    this.weather.update((now - this.at) / 1000, this.camera);
    this.at = now;
    const key = Math.round(smoke * 500);
    if (key === this.last) return;
    this.last = key;
    const fog = this.app.scene.fog;
    this.color.lerp(this.look.haze, SMOKE, smoke);
    fog.color.copy(this.color);
    fog.start = lerp(this.look.fogStart, -20, smoke);
    fog.end = lerp(this.look.fogEnd, 34, smoke);
    this.dome.enabled = smoke > 0.01;
    this.mat.emissive.copy(this.color);
    this.mat.opacity = Math.min(1, smoke * 1.15);
    this.mat.update();
  }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
