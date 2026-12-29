/** Input button bits carried in UserCmd.buttons. */
export const Btn = {
  JUMP: 1 << 0,
  DUCK: 1 << 1,
  WALK: 1 << 2,
  ATTACK: 1 << 3,
  ATTACK2: 1 << 4,
  RELOAD: 1 << 5,
  USE: 1 << 6,
} as const;

/**
 * One simulation tick of player intent. This is the only thing a client is
 * allowed to send for movement; the server runs pmove on it itself.
 */
export interface UserCmd {
  seq: number;
  /** Tick duration in seconds (fixed by the sim, validated by server). */
  dt: number;
  /** Degrees. Yaw around +Y; 0 looks down -Z. Pitch positive = up, clamped ±89. */
  yaw: number;
  pitch: number;
  /** -1..1 each. Forward is +1, right is +1. */
  forward: number;
  side: number;
  buttons: number;
  /** Weapon slot requested this tick, or -1. */
  slot: number;
  /** Server tick (fractional) the client was rendering other players at; drives lag compensation. */
  rt: number;
}

export function createCmd(): UserCmd {
  return { seq: 0, dt: 0, yaw: 0, pitch: 0, forward: 0, side: 0, buttons: 0, slot: -1, rt: 0 };
}

export function copyCmd(out: UserCmd, c: UserCmd): UserCmd {
  return Object.assign(out, c);
}
