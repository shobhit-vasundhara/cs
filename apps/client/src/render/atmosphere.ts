import * as pc from 'playcanvas';
import type { Theme } from './themes.ts';
import { Weather } from './weather.ts';
import type { CollisionWorld } from '@sandline/shared/physics/world.ts';

/** Haze in the distance, and weather. */
export class Atmosphere {
  private readonly camera: pc.Entity;
  readonly weather: Weather;
  private at = performance.now();

  constructor(app: pc.AppBase, camera: pc.Entity) {
    this.weather = new Weather(app);
    this.camera = camera;
  }

  setTheme(look: Theme, world: CollisionWorld): void { this.weather.set(look.weather ?? null, world); }

  update(): void {
    const now = performance.now();
    this.weather.update((now - this.at) / 1000, this.camera);
    this.at = now;
  }
}
