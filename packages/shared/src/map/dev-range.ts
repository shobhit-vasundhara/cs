import { vec3 } from '../math/vec3.ts';
import { type Brush, boxBrush, rampBrush } from '../physics/brush.ts';
import type { MapDef } from './types.ts';

/**
 * dev_range: movement + weapon test range (blockout, not a gameplay map).
 * Every feature exists to verify one mechanic; sizes are in GoldSrc units.
 *
 * Layout (top view, +x right, +z towards the viewer, origin at centre):
 *   north (-z): stairs, step-height tests, jump crates
 *   east  (+x): walkable ramp, steep (unwalkable) ramp, raised platform
 *   west  (-x): crouch tunnel, door-sized gaps, cover pillars
 *   south (+z): long open strafe lane, spawn
 */
export function buildDevRange(): MapDef {
  const b: Brush[] = [];
  const S = 1024; // half-extent
  const WALL_H = 320;

  // Floor and outer walls.
  b.push(boxBrush(-S, -32, -S, S, 0, S, 'floor'));
  b.push(boxBrush(-S - 32, -32, -S - 32, S + 32, WALL_H, -S, 'wall'));
  b.push(boxBrush(-S - 32, -32, S, S + 32, WALL_H, S + 32, 'wall'));
  b.push(boxBrush(-S - 32, -32, -S, -S, WALL_H, S, 'wall'));
  b.push(boxBrush(S, -32, -S, S + 32, WALL_H, S, 'wall'));

  // --- North: stairs (8 steps x 16 high x 32 deep) to a 128-high landing.
  for (let i = 0; i < 8; i++) {
    const z0 = -560 - i * 32;
    b.push(boxBrush(-160, 0, z0 - 32, 0, (i + 1) * 16, z0, i % 2 ? 'trim' : 'concrete'));
  }
  b.push(boxBrush(-160, 0, -S, 160, 128, -816, 'concrete')); // landing
  b.push(boxBrush(0, 0, -816, 160, 128, -720, 'concrete')); // landing lip next to stairs

  // Step-height tests: 16 (step), 18 (max step), 20 (must jump).
  const stepTests = [16, 18, 20];
  stepTests.forEach((h, i) => {
    const x0 = 260 + i * 120;
    b.push(boxBrush(x0, 0, -620, x0 + 80, h, -540, 'trim'));
  });

  // Jump crates: 32, 40 (standing jump, apex 45), 56 (crouch-jump only), 72 (unreachable).
  const crateH = [32, 40, 56, 72];
  crateH.forEach((h, i) => {
    const x0 = 260 + i * 130;
    b.push(boxBrush(x0, 0, -420, x0 + 64, h, -356, 'crate'));
  });

  // --- East: walkable ramp (~20.6 deg) up to a platform, and a steep ramp (~51 deg).
  b.push(rampBrush(560, 0, -200, 816, 96, -72, '+x', 'concrete'));
  b.push(boxBrush(816, 0, -320, S, 96, 64, 'concrete')); // raised platform
  b.push(rampBrush(640, 0, 160, 768, 160, 288, '+x', 'metal')); // steep, slide-off
  b.push(boxBrush(768, 0, 160, S, 160, 288, 'concrete'));

  // --- West: crouch tunnel (48 high clearance) and cover.
  b.push(boxBrush(-720, 48, -320, -560, 112, 0, 'concrete')); // tunnel roof
  b.push(boxBrush(-736, 0, -320, -720, 112, 0, 'wall')); // tunnel side walls
  b.push(boxBrush(-560, 0, -320, -544, 112, 0, 'wall'));
  // Door frame: 56 wide gap between two wall segments (tests hull width 32).
  b.push(boxBrush(-S, 0, 200, -700, 160, 224, 'wall'));
  b.push(boxBrush(-644, 0, 200, -400, 160, 224, 'wall'));
  b.push(boxBrush(-700, 128, 200, -644, 160, 224, 'trim')); // lintel
  // Pillars for corner/strafe peeking.
  for (let i = 0; i < 3; i++) {
    b.push(boxBrush(-380 + i * 200, 0, 420, -316 + i * 200, 192, 484, 'concrete'));
  }
  // Low cover (crouch cover, 40 high).
  b.push(boxBrush(-300, 0, 120, -140, 40, 152, 'crate'));

  return {
    name: 'dev_range',
    view: { pos: vec3(0, 110, 700), yaw: 0, pitch: -4 },
    brushes: b,
    spawns: [{ pos: vec3(0, 0, 800), yaw: 0, team: 'any' }],
    sunDir: vec3(0.45, 0.8, 0.35),
  };
}
