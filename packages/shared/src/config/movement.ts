/**
 * Movement tuning. Values mirror Counter-Strike 1.6 server defaults and
 * pm_shared constants so that movement feel and timing match the reference.
 * Units: GoldSrc units (~1 inch). Time: seconds unless suffixed Ms.
 */
export const MOVEMENT = {
  /** Simulation rate shared by client prediction and server. */
  tickRate: 60,

  gravity: 800, // sv_gravity
  accelerate: 5, // sv_accelerate
  airAccelerate: 10, // sv_airaccelerate
  friction: 4, // sv_friction
  stopSpeed: 75, // sv_stopspeed
  maxVelocity: 2000, // sv_maxvelocity
  stepSize: 18, // sv_stepsize
  /** Wish speed is capped to this while airborne (air strafing). */
  airWishSpeedCap: 30,
  /** Surfaces with normal.y below this are too steep to stand on. */
  minGroundNormalY: 0.7,
  /** Vertical speed above which the player is never considered grounded. */
  groundLeaveSpeed: 180,

  /** +speed (walk) multiplier, applied to weapon max speed. */
  walkMultiplier: 0.52,
  /** Speed multiplier while ducking or ducked. */
  duckMultiplier: 0.333,
  /** Time to complete a ground duck. */
  duckTime: 0.4,
  /** Time for the eyes to come up again. The body stands at once, so nobody is held back by it. */
  standTime: 0.2,
  /** Time for the eyes to go all the way down when ducking in the air, where the body is small at once. */
  airDuckTime: 0.15,

  /** Jump reaches this height (u) in still conditions. */
  jumpHeight: 45,
  /** CS 1.6 stamina after a jump (ms). Slows horizontal speed while > 0. */
  jumpStaminaMs: 1315.789429,
  /** Penalty ratio = (100 - stamina * staminaScale) / 100 */
  staminaScale: 0.019,

  hull: {
    halfWidth: 16,
    standHeight: 72,
    duckHeight: 36,
    standEye: 64,
    duckEye: 30,
  },
} as const;

/** Per-weapon max ground speeds (CS 1.6). Movement reads these via the held weapon. */
export const WEAPON_MAX_SPEED = {
  knife: 250,
  glock: 250,
  usp: 250,
  deagle: 250,
  mp5: 250,
  m4a1: 230,
  ak47: 221,
  awp: 210,
  awpScoped: 150,
} as const;

export const TICK_DT = 1 / MOVEMENT.tickRate;
export const TICK_RATE = MOVEMENT.tickRate;
