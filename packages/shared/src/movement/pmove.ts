import { type Vec3, vec3, copy, set, dot } from '../math/vec3.ts';
import { MOVEMENT } from '../config/movement.ts';
import { type CollisionWorld, createTrace } from '../physics/world.ts';
import { type UserCmd, Btn } from './usercmd.ts';

/**
 * Counter-Strike / GoldSrc style player movement, re-implemented from the
 * published algorithm description. Deterministic for a given world + cmd
 * stream; shared by client prediction and the authoritative server.
 *
 * Conventions: Y-up, position = feet (bottom centre of hull), GoldSrc units.
 */
export interface PlayerMoveState {
  pos: Vec3;
  vel: Vec3;
  onGround: boolean;
  /** Fully ducked: small hull in use. */
  ducked: boolean;
  /** Duck button held and transition in progress (still standing hull). */
  inDuck: boolean;
  /** How far the eyes are down, as seconds of the way: 0 is standing, `duckTime` is all the way down. */
  duckElapsed: number;
  /** CS jump stamina, ms. */
  stamina: number;
  /** Buttons of the previous cmd, for edge detection (no auto-jump). */
  oldButtons: number;
  /** Current eye height above feet (animated while ducking). */
  eyeHeight: number;
  /** Speed of the last landing impact (for landing sounds / fall damage later). */
  landSpeed: number;
}

export function createPlayerMoveState(): PlayerMoveState {
  return {
    pos: vec3(), vel: vec3(), onGround: false, ducked: false, inDuck: false,
    duckElapsed: 0, stamina: 0, oldButtons: 0, eyeHeight: MOVEMENT.hull.standEye, landSpeed: 0,
  };
}

export function copyPlayerMoveState(out: PlayerMoveState, s: PlayerMoveState): PlayerMoveState {
  copy(out.pos, s.pos);
  copy(out.vel, s.vel);
  out.onGround = s.onGround;
  out.ducked = s.ducked;
  out.inDuck = s.inDuck;
  out.duckElapsed = s.duckElapsed;
  out.stamina = s.stamina;
  out.oldButtons = s.oldButtons;
  out.eyeHeight = s.eyeHeight;
  out.landSpeed = s.landSpeed;
  return out;
}

const H = MOVEMENT.hull;
export const STAND_MINS = vec3(-H.halfWidth, 0, -H.halfWidth);
export const STAND_MAXS = vec3(H.halfWidth, H.standHeight, H.halfWidth);
export const DUCK_MINS = vec3(-H.halfWidth, 0, -H.halfWidth);
export const DUCK_MAXS = vec3(H.halfWidth, H.duckHeight, H.halfWidth);

const JUMP_SPEED = Math.sqrt(2 * MOVEMENT.gravity * MOVEMENT.jumpHeight);
const MAX_CLIP_PLANES = 5;
const UNSTICK_Y = [0.125, 0.5, 1, 2, 4, 8, 18, -0.5, -2];
const UNSTICK_XZ: ReadonlyArray<readonly [number, number]> = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [4, 0], [-4, 0], [0, 4], [0, -4]];
const AIR_DUCK_OFFSET = (H.standHeight - H.duckHeight) / 2;

/** Movement context: one per simulation owner. Holds scratch to stay allocation-free. */
export class PlayerMover {
  readonly world: CollisionWorld;
  private readonly tr = createTrace();
  private readonly tr2 = createTrace();
  private readonly tmp = vec3();
  private readonly tmp2 = vec3();
  private readonly wishDir = vec3();
  private readonly fwd = vec3();
  private readonly right = vec3();
  private readonly planes: Vec3[] = Array.from({ length: MAX_CLIP_PLANES }, () => vec3());
  private readonly origVel = vec3();
  private readonly primalVel = vec3();
  private readonly downPos = vec3();
  private readonly downVel = vec3();
  private readonly origPos = vec3();
  private readonly origMoveVel = vec3();
  private s!: PlayerMoveState;
  private dt = 0;

  constructor(world: CollisionWorld) {
    this.world = world;
  }

  mins(): Vec3 { return this.s.ducked ? DUCK_MINS : STAND_MINS; }
  maxs(): Vec3 { return this.s.ducked ? DUCK_MAXS : STAND_MAXS; }

  /** Advance `state` by one user command. `maxSpeed` comes from the held weapon. */
  move(state: PlayerMoveState, cmd: UserCmd, maxSpeed: number): void {
    this.s = state;
    this.dt = cmd.dt;
    const s = state;
    const pressed = cmd.buttons & ~s.oldButtons;
    s.landSpeed = 0;

    this.unstick();

    // Timers.
    if (s.stamina > 0) s.stamina = Math.max(0, s.stamina - cmd.dt * 1000);

    // Basis from yaw only (movement ignores pitch on the ground and in the air).
    const yaw = (cmd.yaw * Math.PI) / 180;
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    set(this.fwd, -sy, 0, -cy);
    set(this.right, cy, 0, -sy);

    // Wish speed: weapon speed scaled by walk/duck (CS clamps first, then +speed).
    let speed = maxSpeed;
    if (cmd.buttons & Btn.WALK) speed *= MOVEMENT.walkMultiplier;

    this.duck(cmd, pressed);
    if (cmd.buttons & Btn.DUCK || s.inDuck || s.ducked) speed *= MOVEMENT.duckMultiplier;

    const wx = this.fwd.x * cmd.forward + this.right.x * cmd.side;
    const wz = this.fwd.z * cmd.forward + this.right.z * cmd.side;
    const wlen = Math.hypot(wx, wz);
    let wishSpeed = 0;
    if (wlen > 1e-6) {
      set(this.wishDir, wx / wlen, 0, wz / wlen);
      wishSpeed = speed * Math.min(1, wlen);
    } else {
      set(this.wishDir, 0, 0, 0);
    }

    this.categorize();
    const wasOnGround = s.onGround;
    const fallSpeed = -s.vel.y;

    if (cmd.buttons & Btn.JUMP) {
      if (pressed & Btn.JUMP) this.jump();
    }

    // First half of gravity.
    if (!s.onGround) s.vel.y -= MOVEMENT.gravity * 0.5 * this.dt;
    this.clampVelocity();

    if (s.onGround) {
      s.vel.y = 0;
      this.friction();
      this.walkMove(wishSpeed);
    } else {
      this.airMove(wishSpeed);
    }

    this.categorize();
    if (!s.onGround) {
      s.vel.y -= MOVEMENT.gravity * 0.5 * this.dt;
    } else {
      s.vel.y = 0;
      if (!wasOnGround) s.landSpeed = Math.max(0, fallSpeed);
    }
    this.clampVelocity();
    this.updateEye();
    s.oldButtons = cmd.buttons;
  }

  /**
   * If the hull overlaps solid (spawned on a surface, or a float error),
   * nudge it to the nearest free spot (like GoldSrc PM_CheckStuck).
   */
  private unstick(): void {
    const s = this.s;
    const mins = this.mins(), maxs = this.maxs();
    if (!this.world.testPosition(s.pos, mins, maxs, this.tr)) return;
    const p = this.tmp;
    for (const dy of UNSTICK_Y) {
      for (const [dx, dz] of UNSTICK_XZ) {
        set(p, s.pos.x + dx, s.pos.y + dy, s.pos.z + dz);
        if (!this.world.testPosition(p, mins, maxs, this.tr)) {
          copy(s.pos, p);
          return;
        }
      }
    }
  }

  private jump(): void {
    const s = this.s;
    if (!s.onGround) return;
    // Stamina penalty from a recent jump (prevents chained bunny hops gaining speed).
    if (s.stamina > 0) {
      const ratio = (100 - s.stamina * MOVEMENT.staminaScale) / 100;
      s.vel.x *= ratio;
      s.vel.z *= ratio;
    }
    s.vel.y = JUMP_SPEED;
    s.stamina = MOVEMENT.jumpStaminaMs;
    s.onGround = false;
  }

  private duck(cmd: UserCmd, pressed: number): void {
    const s = this.s;
    const held = (cmd.buttons & Btn.DUCK) !== 0;
    if (held) {
      // Someone still coming up goes down from there.
      if (!s.ducked && !s.inDuck && pressed & Btn.DUCK) s.inDuck = true;
      if (s.inDuck) {
        s.duckElapsed += this.dt;
        if (s.duckElapsed >= MOVEMENT.duckTime || !s.onGround) this.finishDuck();
      }
    } else if (s.ducked || s.inDuck) {
      this.tryUnduck();
    }
    if (s.ducked) s.duckElapsed = Math.min(MOVEMENT.duckTime, s.duckElapsed + (this.dt * MOVEMENT.duckTime) / MOVEMENT.airDuckTime);
    else if (!s.inDuck) s.duckElapsed = Math.max(0, s.duckElapsed - (this.dt * MOVEMENT.duckTime) / MOVEMENT.standTime);
  }

  private finishDuck(): void {
    const s = this.s;
    s.inDuck = false;
    s.ducked = true;
    if (!s.onGround) {
      // Mid-air duck keeps the hull centre fixed, so feet rise by half the
      // height difference (GoldSrc duck-jump behaviour).
      s.pos.y += AIR_DUCK_OFFSET;
      this.shiftEye(-AIR_DUCK_OFFSET);
    }
    this.categorize();
  }

  private tryUnduck(): void {
    const s = this.s;
    if (!s.ducked) {
      // Released before the duck finished: hull never changed.
      s.inDuck = false;
      return;
    }
    const test = copy(this.tmp, s.pos);
    if (!s.onGround) test.y -= AIR_DUCK_OFFSET;
    if (this.world.testPosition(test, STAND_MINS, STAND_MAXS, this.tr)) return; // blocked: stay ducked
    copy(s.pos, test);
    s.ducked = false;
    s.inDuck = false;
    if (!s.onGround) this.shiftEye(AIR_DUCK_OFFSET);
    this.categorize();
  }

  private updateEye(): void {
    const t = Math.min(1, this.s.duckElapsed / MOVEMENT.duckTime);
    this.s.eyeHeight = H.standEye + (H.duckEye - H.standEye) * t * t * (3 - 2 * t); // smoothstep, like HL's spline
  }

  /** The feet were moved: keep the eyes where they are in the world, and let them go on from there. */
  private shiftEye(by: number): void {
    const t = Math.min(1, this.s.duckElapsed / MOVEMENT.duckTime), down = t * t * (3 - 2 * t) - by / (H.standEye - H.duckEye), k = Math.max(0, Math.min(1, down));
    // The smoothstep the other way round.
    this.s.duckElapsed = (0.5 - Math.sin(Math.asin(1 - 2 * k) / 3)) * MOVEMENT.duckTime;
  }

  private categorize(): void {
    const s = this.s;
    if (s.vel.y > MOVEMENT.groundLeaveSpeed) {
      s.onGround = false;
      return;
    }
    const down = this.tmp2;
    set(down, s.pos.x, s.pos.y - 2, s.pos.z);
    const tr = this.world.trace(s.pos, down, this.mins(), this.maxs(), this.tr);
    if (tr.fraction === 1 || tr.normal.y < MOVEMENT.minGroundNormalY) {
      s.onGround = false;
    } else {
      s.onGround = true;
      if (!tr.startSolid && !tr.allSolid) copy(s.pos, tr.endPos);
    }
  }

  private friction(): void {
    const v = this.s.vel;
    const speed = Math.hypot(v.x, v.y, v.z);
    if (speed < 0.1) return;
    const control = speed < MOVEMENT.stopSpeed ? MOVEMENT.stopSpeed : speed;
    const drop = control * MOVEMENT.friction * this.dt;
    let ns = speed - drop;
    if (ns < 0) ns = 0;
    ns /= speed;
    v.x *= ns; v.y *= ns; v.z *= ns;
  }

  private accelerate(wishSpeed: number, accel: number): void {
    const v = this.s.vel;
    const current = dot(v, this.wishDir);
    const add = wishSpeed - current;
    if (add <= 0) return;
    let accelSpeed = accel * this.dt * wishSpeed;
    if (accelSpeed > add) accelSpeed = add;
    v.x += accelSpeed * this.wishDir.x;
    v.y += accelSpeed * this.wishDir.y;
    v.z += accelSpeed * this.wishDir.z;
  }

  private airAccelerate(wishSpeed: number, accel: number): void {
    if (wishSpeed === 0) return;
    const v = this.s.vel;
    const wishSpd = Math.min(wishSpeed, MOVEMENT.airWishSpeedCap);
    const current = dot(v, this.wishDir);
    const add = wishSpd - current;
    if (add <= 0) return;
    let accelSpeed = accel * wishSpeed * this.dt;
    if (accelSpeed > add) accelSpeed = add;
    v.x += accelSpeed * this.wishDir.x;
    v.y += accelSpeed * this.wishDir.y;
    v.z += accelSpeed * this.wishDir.z;
  }

  private walkMove(wishSpeed: number): void {
    const s = this.s;
    const w = this.world;

    // CS 1.6: lingering jump stamina slows ground speed after landing.
    if (s.stamina > 0) {
      const ratio = (100 - s.stamina * MOVEMENT.staminaScale) / 100;
      s.vel.x *= ratio;
      s.vel.z *= ratio;
    }

    s.vel.y = 0;
    this.accelerate(wishSpeed, MOVEMENT.accelerate);
    s.vel.y = 0;

    const spd = Math.hypot(s.vel.x, s.vel.z);
    if (spd < 1) {
      s.vel.x = 0;
      s.vel.z = 0;
      return;
    }

    const dest = this.tmp;
    set(dest, s.pos.x + s.vel.x * this.dt, s.pos.y, s.pos.z + s.vel.z * this.dt);
    let tr = w.trace(s.pos, dest, this.mins(), this.maxs(), this.tr);
    if (tr.fraction === 1) {
      copy(s.pos, tr.endPos);
      return;
    }

    // Try sliding along the floor, and separately stepping up then sliding; keep the farther.
    copy(this.origPos, s.pos);
    copy(this.origMoveVel, s.vel);

    this.flyMove();
    copy(this.downPos, s.pos);
    copy(this.downVel, s.vel);

    copy(s.pos, this.origPos);
    copy(s.vel, this.origMoveVel);

    set(dest, s.pos.x, s.pos.y + MOVEMENT.stepSize, s.pos.z);
    tr = w.trace(s.pos, dest, this.mins(), this.maxs(), this.tr);
    if (!tr.startSolid && !tr.allSolid) copy(s.pos, tr.endPos);

    this.flyMove();

    set(dest, s.pos.x, s.pos.y - MOVEMENT.stepSize, s.pos.z);
    tr = w.trace(s.pos, dest, this.mins(), this.maxs(), this.tr);
    if (tr.normal.y < MOVEMENT.minGroundNormalY) {
      // Stepped onto something unwalkable: use the slide result.
      copy(s.pos, this.downPos);
      copy(s.vel, this.downVel);
      return;
    }
    if (!tr.startSolid && !tr.allSolid) copy(s.pos, tr.endPos);

    const dx = this.downPos.x - this.origPos.x, dz = this.downPos.z - this.origPos.z;
    const ux = s.pos.x - this.origPos.x, uz = s.pos.z - this.origPos.z;
    if (dx * dx + dz * dz > ux * ux + uz * uz) {
      copy(s.pos, this.downPos);
      copy(s.vel, this.downVel);
    } else {
      s.vel.y = this.downVel.y;
    }
  }

  private airMove(wishSpeed: number): void {
    this.airAccelerate(wishSpeed, MOVEMENT.airAccelerate);
    this.flyMove();
  }

  /** Slide move with up to 4 bumps against up to 5 clip planes (GoldSrc PM_FlyMove). */
  private flyMove(): void {
    const s = this.s;
    const w = this.world;
    const tr = this.tr2;
    const end = this.tmp2;
    copy(this.origVel, s.vel);
    copy(this.primalVel, s.vel);
    let numPlanes = 0;
    let timeLeft = this.dt;

    for (let bump = 0; bump < 4; bump++) {
      if (s.vel.x === 0 && s.vel.y === 0 && s.vel.z === 0) break;
      set(end, s.pos.x + timeLeft * s.vel.x, s.pos.y + timeLeft * s.vel.y, s.pos.z + timeLeft * s.vel.z);
      w.trace(s.pos, end, this.mins(), this.maxs(), tr);

      if (tr.allSolid) {
        set(s.vel, 0, 0, 0);
        return;
      }
      if (tr.fraction > 0) {
        copy(s.pos, tr.endPos);
        copy(this.origVel, s.vel);
        numPlanes = 0;
      }
      if (tr.fraction === 1) break;

      timeLeft -= timeLeft * tr.fraction;
      if (numPlanes >= MAX_CLIP_PLANES) {
        set(s.vel, 0, 0, 0);
        break;
      }
      copy(this.planes[numPlanes++], tr.normal);

      // On ground (or 1 plane): plain clip against the new plane.
      if (s.onGround && numPlanes === 1) {
        clipVelocity(this.origVel, tr.normal, s.vel, 1);
        copy(this.origVel, s.vel);
        continue;
      }

      let i = 0;
      for (; i < numPlanes; i++) {
        clipVelocity(this.origVel, this.planes[i], s.vel, 1);
        let j = 0;
        for (; j < numPlanes; j++) {
          if (j !== i && dot(s.vel, this.planes[j]) < 0) break;
        }
        if (j === numPlanes) break; // velocity is valid against all planes
      }
      if (i === numPlanes) {
        // Stuck in a crease: slide along it, or stop.
        if (numPlanes !== 2) {
          set(s.vel, 0, 0, 0);
          break;
        }
        const p0 = this.planes[0], p1 = this.planes[1];
        const dir = this.tmp;
        set(dir, p0.y * p1.z - p0.z * p1.y, p0.z * p1.x - p0.x * p1.z, p0.x * p1.y - p0.y * p1.x);
        const d = dot(dir, s.vel);
        s.vel.x = dir.x * d; s.vel.y = dir.y * d; s.vel.z = dir.z * d;
      }
      // Avoid oscillating into corners.
      if (dot(s.vel, this.primalVel) <= 0) {
        set(s.vel, 0, 0, 0);
        break;
      }
    }
  }

  private clampVelocity(): void {
    const v = this.s.vel;
    const m = MOVEMENT.maxVelocity;
    if (v.x > m) v.x = m; else if (v.x < -m) v.x = -m;
    if (v.y > m) v.y = m; else if (v.y < -m) v.y = -m;
    if (v.z > m) v.z = m; else if (v.z < -m) v.z = -m;
  }
}

function clipVelocity(vin: Vec3, normal: Vec3, out: Vec3, overbounce: number): void {
  const backoff = dot(vin, normal) * overbounce;
  out.x = vin.x - normal.x * backoff;
  out.y = vin.y - normal.y * backoff;
  out.z = vin.z - normal.z * backoff;
  if (out.x > -0.1 && out.x < 0.1) out.x = 0;
  if (out.y > -0.1 && out.y < 0.1) out.y = 0;
  if (out.z > -0.1 && out.z < 0.1) out.z = 0;
}
