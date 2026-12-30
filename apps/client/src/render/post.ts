import * as pc from 'playcanvas';
import type { QualityPreset } from '../settings/settings.ts';
import { Screen } from './screen.ts';

/** Some effect toggles exist at runtime but are missing from the 2.x typings. */
const enable = (fx: object, on: boolean) => ((fx as { enabled: boolean }).enabled = on);

/**
 * How the picture gets to the screen. High and ultra: HDR scene target, SSAO, glow and sharpening. Low and medium: one
 * pass into `Screen`, without any of that, for the highest frame rate. Colours are the same in all of them.
 */
export class PostFx {
  readonly frame: pc.CameraFrame;
  readonly screen: Screen;

  constructor(app: pc.AppBase, camera: pc.CameraComponent) {
    this.screen = new Screen(app, camera);
    camera.toneMapping = pc.TONEMAP_NEUTRAL;
    this.frame = new pc.CameraFrame(app, camera);
    const f = this.frame;
    f.rendering.toneMapping = pc.TONEMAP_NEUTRAL;
    f.rendering.samples = 4;
    f.rendering.sharpness = 0.01;

    f.ssao.type = pc.SSAOTYPE_LIGHTING;
    f.ssao.blurEnabled = true;
    f.ssao.intensity = 0.42;
    f.ssao.radius = 26;
    f.ssao.samples = 12;
    f.ssao.power = 3;
    f.ssao.minAngle = 16;
    f.ssao.scale = 0.5;

    f.bloom.intensity = 0.006;
    f.bloom.blurLevel = 14;

    f.vignette.intensity = 0;
    f.update();
  }

  /** `scale`: share of the canvas per side that is drawn. `samples`: smoothness of edges, 1, 2 or 4. */
  apply(q: QualityPreset, scale: number, samples: number, soft = false): void {
    const { frame: f, screen } = this, on = q === 'high' || q === 'ultra';
    screen.scale = scale;
    screen.samples = samples;
    screen.soft = soft;
    // The one that goes off first: each of them takes over the camera.
    if (on) screen.enabled = false; else enable(f, false);
    if (!on) { screen.enabled = true; screen.update(); return; }
    f.rendering.samples = samples;
    f.rendering.renderTargetScale = scale;
    f.ssao.type = q === 'ultra' ? pc.SSAOTYPE_LIGHTING : pc.SSAOTYPE_NONE;
    enable(f, true);
    f.update();
  }
}
