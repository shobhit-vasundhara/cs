import type { WeaponId } from '@sandline/shared/weapons/defs.ts';

/** Offsets from the rest pose at a time in seconds: x, y, z (inches), pitch, yaw, roll (degrees). */
export type Key = readonly [t: number, x: number, y: number, z: number, rx: number, ry: number, rz: number];

/** Smooth curve through `keys` at `t` seconds, starting from `from`, with a stop at both ends. At rest outside. */
export function play(keys: readonly Key[] | null, t: number, from: readonly number[], out: number[]): void {
  const n = keys ? keys.findIndex((k) => t < k[0]) : -1;
  if (!keys || n < 0 || t < 0) { out.fill(0); return; }
  const last = keys.length - 1;
  const at = (i: number, c: number) => (i < 0 ? from[c] : keys[Math.min(i, last)][c + 1]), time = (i: number) => (i < 0 ? 0 : keys[Math.min(i, last)][0]);
  const slope = (i: number, c: number) => (i < 0 || i >= last ? 0 : (at(i + 1, c) - at(i - 1, c)) / (time(i + 1) - time(i - 1)));
  const t0 = time(n - 1), h = time(n) - t0, u = (t - t0) / h, u2 = u * u, u3 = u2 * u;
  for (let c = 0; c < 6; c++) out[c] = (2 * u3 - 3 * u2 + 1) * at(n - 1, c) + (u3 - 2 * u2 + u) * h * slope(n - 1, c) + (3 * u2 - 2 * u3) * at(n, c) + (u3 - u2) * h * slope(n, c);
}

/** Taking a weapon out. `work` is when a hand cocks it: the left one on a slide or handle, the right one on the AWP's bolt. */
export interface Draw { from: readonly number[]; keys: readonly Key[]; work?: readonly [start: number, end: number] }

/** Up from the hip with the muzzle low, over to one side while the handle is pulled, then into the shoulder. All end before the gun may fire. */
const RIFLE: Draw = {
  from: [6, -13, 6, -30, 30, 34],
  keys: [[0.16, 1, -2.4, 0.8, 4, 9, 18], [0.27, -0.8, 0.9, 1.2, 9, 0, 13], [0.42, -0.9, 0.9, 1.4, 9, 3, 17], [0.62, -0.7, 0.7, 1.2, 8, 3, 15], [0.8, 0.1, -0.5, 0.3, -1.6, 0.4, -2], [0.95, 0, 0, 0, 0, 0, 0]],
  work: [0.24, 0.8],
};
const M4: Draw = {
  from: [-2, -13, 5, -26, -24, -26],
  keys: [[0.16, 0.2, -2, 1, 8, -5, -10], [0.28, -0.6, 0.6, 1.4, 12, 2, -7], [0.45, -0.6, 0.4, 1.6, 12, 3, -8], [0.62, -0.5, 0.3, 1.4, 10, 2, -6], [0.8, 0, -0.5, 0.2, -1.8, 0, 2], [0.95, 0, 0, 0, 0, 0, 0]],
  work: [0.24, 0.8],
};
const SMG: Draw = {
  from: [7, -12, 5, -18, 40, 26],
  keys: [[0.15, 1, -1.8, 0.8, 6, 12, 10], [0.26, -0.8, 0.5, 1.2, 12, 2, -12], [0.45, -0.8, 0.3, 1.3, 13, 2, -14], [0.6, -0.4, 0.1, 1, 8, 1, -9], [0.76, 0, -0.5, 0.2, -1.5, 0, 2], [0.9, 0, 0, 0, 0, 0, 0]],
  work: [0.22, 0.74],
};
const AWP: Draw = {
  from: [8, -14, 7, -26, 36, 30],
  keys: [[0.2, 1.2, -2.8, 1, 5, 9, 12], [0.36, -0.4, 0.8, 1, 5, 2, 2], [1.0, -0.2, 0.2, 0.4, 2, 0, 0], [1.2, 0, 0, 0, 0, 0, 0]],
  work: [0.34, 1.08],
};
const PISTOL: Draw = {
  from: [5, -11, 6, -40, 16, 18],
  keys: [[0.13, 0.8, -1, 1.4, 14, 4, 6], [0.22, -0.3, 0.8, 1.6, 13, 0, -5], [0.36, -0.4, 0.8, 1.9, 13, 1, -8], [0.48, -0.3, 0.6, 1.4, 9, 1, -5], [0.6, 0, -0.35, 0.1, -2.4, 0, 1], [0.72, 0, 0, 0, 0, 0, 0]],
  work: [0.18, 0.62],
};
/** Heavier: swings up past level before the slide is worked. */
const DEAGLE: Draw = {
  from: [6, -12, 7, -46, 20, 28],
  keys: [[0.14, 0.8, -0.6, 1.8, 26, 5, 10], [0.23, -0.4, 1, 2.2, 20, 0, -8], [0.37, -0.5, 0.9, 2.6, 18, 1, -12], [0.49, -0.3, 0.6, 1.6, 11, 1, -7], [0.61, 0, -0.5, 0.1, -3.5, 0, 1.5], [0.73, 0, 0, 0, 0, 0, 0]],
  work: [0.19, 0.63],
};
/** The knife is moved by the arm: see KNIFE_DRAW. */
const KNIFE: Draw = { from: [0, 0, 0, 0, 0, 0], keys: [] };
const SMALL: Draw = {
  from: [4, -13, 5, -36, 10, 24],
  keys: [[0.16, 0.4, -0.6, 0.4, 7, 3, 5], [0.26, -0.2, 0.5, 0, 3, -2, -3], [0.4, 0, 0, 0, 0, 0, 0]],
};
export const DRAWS: Record<WeaponId, Draw> = { ak47: RIFLE, m4a1: M4, awp: AWP, mp5: SMG, glock: PISTOL, usp: PISTOL, deagle: DEAGLE, knife: KNIFE, he: SMALL, flash: SMALL, smoke: SMALL, c4: SMALL };

/** Seconds the old weapon takes to drop out of view. It runs inside the draw time of the new one. */
export const AWAY = 0.075;

/**
 * The knife arm at a time in seconds: wrist, then elbow (inches from the eye; only the direction of the elbow counts),
 * roll of the forearm (0: blade up, 90: blade to the left with the palm down, -90: to the right with the palm up) and
 * tilt of the wrist, which lays the blade forward. The knife sits in the fist, so the wrist can never bend further
 * than the tilt written here.
 */
export type ArmKey = readonly [t: number, wx: number, wy: number, wz: number, ex: number, ey: number, ez: number, roll: number, tilt: number];

/** Smooth curve through `keys` from the state `from`. Stays on the last key. */
export function track(keys: readonly ArmKey[], t: number, from: readonly number[], out: number[]): void {
  const last = keys.length - 1, n = keys.findIndex((k) => t < k[0]);
  if (n < 0) { for (let c = 0; c < 8; c++) out[c] = keys[last][c + 1]; return; }
  const at = (i: number, c: number) => (i < 0 ? from[c] : keys[i][c + 1]), time = (i: number) => (i < 0 ? 0 : keys[i][0]);
  // No faster than three times the slower neighbour, and flat at a turning point, so the curve never overshoots.
  const slope = (i: number, c: number) => {
    if (i < 0 || i >= last) return 0;
    const a = (at(i, c) - at(i - 1, c)) / (time(i) - time(i - 1)), b = (at(i + 1, c) - at(i, c)) / (time(i + 1) - time(i));
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const t0 = time(n - 1), h = time(n) - t0, u = Math.max(0, t - t0) / h, u2 = u * u, u3 = u2 * u;
  for (let c = 0; c < 8; c++) out[c] = (2 * u3 - 3 * u2 + 1) * at(n - 1, c) + (u3 - 2 * u2 + u) * h * slope(n - 1, c) + (3 * u2 - 2 * u3) * at(n, c) + (u3 - u2) * h * slope(n, c);
}

const REST = [7.4, -8.4, -18, 14, -13.8, -9, 4, 27] as const;
/** The fist comes up from the hip with the blade upright, then the wrist lays it forward. */
export const KNIFE_FROM: readonly number[] = [10.4, -17, -14, 14.5, -23, -6.5, -48, 0];
export const KNIFE_DRAW: readonly ArmKey[] = [[0.24, 7.6, -7.7, -17.6, 14, -13.8, -8.8, -10, 12], [0.46, ...REST]];
/**
 * Knife attacks. The hit lands on the click, as in CS, so the blade has to be across the view within a tenth of a
 * second: short wind-up, wide fast cut with the forearm rolling over, slower way back.
 */
export const SLASH_L: readonly ArmKey[] = [[0.045, 11, -5, -16, 16, -12, -7.5, -12, 6], [0.095, 3.5, -4.2, -20, 13, -11, -11, 42, 24], [0.15, -4.4, -6, -19.4, 7.6, -13.5, -11, 86, 26], [0.21, -6.4, -8.2, -17.6, 6, -16, -9, 96, 22], [0.5, ...REST]];
/** Back again, rising from the left. */
export const SLASH_R: readonly ArmKey[] = [[0.055, -5.8, -7, -18, 6.3, -15, -9.5, 96, 14], [0.105, 0, -4.6, -20, 10.5, -12, -11.5, 58, 22], [0.16, 9, -4.4, -18, 15.5, -11, -9, -8, 18], [0.22, 11.5, -6.4, -16, 16.5, -13, -7.5, -26, 10], [0.5, ...REST]];
/** Drawn back beside the ribs with the palm turning up, then driven at the crosshair and pulled out. */
export const STAB: readonly ArmKey[] = [[0.07, 9.5, -7.8, -12.5, 15.5, -13, -4, -44, 34], [0.145, 3.4, -6.6, -23.5, 12, -13, -12.5, -84, 36], [0.25, 3.3, -6.8, -23.8, 12, -13.2, -12.8, -84, 36], [0.45, 7.2, -8.6, -16, 14.4, -13.6, -7, -30, 32], [0.72, ...REST]];
/** Between these times the blade moves fast enough to leave a streak. */
export const STREAK = { slash: [0.05, 0.2], stab: [0.08, 0.15] } as const;

/** Every shot throws the gun another way, in this order: sideways turn and tilt. */
export const THROWS = [[0.55, 1], [-1, -0.55], [0.8, -1], [-0.45, 0.7]] as const;

/** The same attacks as others see them, for the hand of the figure in the world. The body turns with the hand. */
export const BODY_SLASH_L: readonly Key[] = [[0.06, 7, 8, 5, 6, -46, -40], [0.12, -3, 7, -9, -20, 6, 20], [0.19, -15, 1, -6, -24, 58, 64], [0.27, -15, -3, -2, -16, 56, 60], [0.46, 0, 0, 0, 0, 0, 0]];
export const BODY_SLASH_R: readonly Key[] = [[0.07, -14, 3, -3, -16, 58, 60], [0.13, -4, 7, -9, -16, 14, 10], [0.2, 8, 6, -4, -4, -44, -50], [0.28, 8, 1, 2, 0, -36, -40], [0.46, 0, 0, 0, 0, 0, 0]];
export const BODY_STAB: readonly Key[] = [[0.08, 5, 8, 7, -10, -6, 0], [0.16, -4, 4, -13, -46, 6, 0], [0.28, -4, 3, -13, -48, 6, 0], [0.6, 0, 0, 0, 0, 0, 0]];
