import * as pc from 'playcanvas';
import type { QualityPreset } from '../settings/settings.ts';

/** Some effect toggles exist at runtime but are missing from the 2.x typings. */
const enable = (fx: object, on: boolean) => ((fx as { enabled: boolean }).enabled = on);

/**
 * Post-processing chain on the main camera: HDR scene target, SSAO, bloom,
 * neutral tonemapping, a light colour grade and sharpening.
 * Quality presets scale what runs.
 */
export class PostFx {
  readonly frame: pc.CameraFrame;

  constructor(app: pc.AppBase, camera: pc.CameraComponent) {
    // Used when the extra passes are off: straight to the screen.
    camera.toneMapping = pc.TONEMAP_NEUTRAL;
    this.frame = new pc.CameraFrame(app, camera);
    const f = this.frame;
    f.rendering.toneMapping = pc.TONEMAP_NEUTRAL;
    f.rendering.samples = 4;
    f.rendering.sharpness = 0.35;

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

    enable(f.grading, true);
    f.grading.brightness = 1.02;
    f.grading.contrast = 1.08;
    f.grading.saturation = 0.95;
    f.grading.tint = new pc.Color(1.0, 0.99, 0.97);

    f.vignette.intensity = 0;
    f.update();
  }

  /** Low and medium skip the whole chain: one pass straight to the screen, for the highest frame rate. */
  applyQuality(q: QualityPreset): void {
    const f = this.frame, on = q === 'high' || q === 'ultra';
    enable(f, on);
    if (!on) return;
    f.ssao.type = q === 'ultra' ? pc.SSAOTYPE_LIGHTING : pc.SSAOTYPE_NONE;
    f.update();
  }
}
