import * as pc from 'playcanvas';
import type { MapDef } from '@sandline/shared/map/types.ts';
import { themeOf } from './themes.ts';
import type { QualityPreset } from '../settings/settings.ts';

/** Most pixels per CSS pixel and side that the scene is drawn with. Shadows are baked, so quality only sets resolution and post effects. */
const PIXEL_RATIO: Record<QualityPreset, number> = { low: 1, medium: 1.5, high: 2, ultra: 2 };

/** Scene-wide lighting that is the same on every map. */
export function setupLighting(app: pc.AppBase): void {
  // Ambient comes from the sky's image-based lighting (envAtlas); this is the fallback.
  app.scene.ambientLight = new pc.Color(0.36, 0.38, 0.42);
  app.scene.exposure = 1.05;
  app.scene.skyboxIntensity = 1;
  // Nothing casts real-time shadows: without this the engine compiles shadow variants mid-game.
  app.scene.lighting.shadowsEnabled = false;
  app.scene.lighting.cookiesEnabled = false;
  // Near things first: what they hide costs no shading.
  app.scene.layers.getLayerById(pc.LAYERID_WORLD)!.opaqueSortMode = pc.SORTMODE_FRONT2BACK;
}

export function setFog(app: pc.AppBase, map: MapDef): void {
  const fog = app.scene.fog, look = themeOf(map);
  fog.type = pc.FOG_LINEAR;
  fog.color.copy(look.haze);
  fog.start = look.fogStart;
  fog.end = look.fogEnd;
}

export function makeSun(map: MapDef): pc.Entity {
  const look = themeOf(map), sun = new pc.Entity('sun');
  sun.addComponent('light', {
    type: 'directional',
    color: new pc.Color(...look.sunColor),
    intensity: look.sunPower,
    castShadows: false,
    // The map's sunlight is in the lightmap; this light is for things that move.
    affectDynamic: true,
    affectLightmapped: false,
  });
  // Directional lights shine down their local -Y axis: orient -Y opposite to sunDir.
  const d = map.sunDir;
  const target = new pc.Vec3(-d.x, -d.y, -d.z).normalize();
  const q = new pc.Quat().setFromAxisAngle(
    new pc.Vec3().cross(new pc.Vec3(0, -1, 0), target).normalize(),
    Math.acos(Math.max(-1, Math.min(1, -target.y))) * pc.math.RAD_TO_DEG,
  );
  sun.setRotation(q);
  return sun;
}

/** Set the size of the canvas, which depends on the screen only. Returns the share of it, per side, that this quality draws. */
export function canvasShare(app: pc.AppBase, q: QualityPreset): number {
  const screen = window.devicePixelRatio || 1, canvas = Math.min(screen, Math.max(1.5, PIXEL_RATIO[q]));
  app.graphicsDevice.maxPixelRatio = canvas;
  return Math.min(screen, PIXEL_RATIO[q]) / canvas;
}
