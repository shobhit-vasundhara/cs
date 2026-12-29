import * as pc from 'playcanvas';
import { verticalFovFromCs } from '../settings/settings.ts';

/**
 * First-person camera. Position comes from the interpolated sim state; angles
 * come straight from input (never smoothed or interpolated). No head bob,
 * no roll, no inertia.
 */
export class FpsCamera {
  readonly entity: pc.Entity;

  constructor(app: pc.AppBase) {
    this.entity = new pc.Entity('camera');
    this.entity.addComponent('camera', {
      clearColor: new pc.Color(0.7, 0.68, 0.62),
      nearClip: 1,
      farClip: 12000,
      fov: verticalFovFromCs(90),
      toneMapping: pc.TONEMAP_ACES,
      gammaCorrection: pc.GAMMA_SRGB,
    });
    app.root.addChild(this.entity);
  }

  setFov(csFov: number): void {
    this.entity.camera!.fov = verticalFovFromCs(csFov);
  }

  /** Place the eye. pitch/yaw in degrees, matching UserCmd conventions. */
  update(x: number, y: number, z: number, pitch: number, yaw: number): void {
    this.entity.setPosition(x, y, z);
    this.entity.setEulerAngles(pitch, yaw, 0);
  }
}
