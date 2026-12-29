import { type Vec3 } from '../math/vec3.ts';
import { TICK_DT } from '../config/movement.ts';
import { Btn, type UserCmd } from '../movement/usercmd.ts';
import type { PlayerMover, PlayerMoveState } from '../movement/pmove.ts';
import { armoryMaxSpeed, type ArmoryState, type WeaponEvent, type WeaponSim } from '../weapons/weapon-sim.ts';

/** Player state that the client predicts. The server owns the truth; both run stepPlayer on it. */
export interface PlayerCore {
  id: number;
  move: PlayerMoveState;
  armory: ArmoryState;
}

export interface StepContext {
  /** Freeze time: may look, switch and reload, but not move or shoot. */
  frozen: boolean;
  /** Planting or defusing: rooted to the spot. */
  busy: boolean;
  /** Feet positions of other living players (soft body collision). */
  others: readonly Vec3[];
}

const BODY = 30;

/** Run one command. This is the only place player state advances, on either side of the network. */
export function stepPlayer(mover: PlayerMover, weapons: WeaponSim, p: PlayerCore, cmd: UserCmd, ctx: StepContext, events: WeaponEvent[]): void {
  cmd.dt = TICK_DT;
  let forward = clampAxis(cmd.forward), side = clampAxis(cmd.side), buttons = cmd.buttons;
  if (ctx.frozen || ctx.busy) {
    forward = side = 0;
    buttons &= ctx.frozen ? Btn.RELOAD | Btn.DUCK : Btn.DUCK;
  }
  const wasForward = cmd.forward, wasSide = cmd.side, wasButtons = cmd.buttons;
  cmd.forward = forward; cmd.side = side; cmd.buttons = buttons;

  // Bodies push apart instead of blocking, so prediction stays smooth and nobody gets stuck.
  const m = p.move;
  for (const o of ctx.others) {
    const dx = m.pos.x - o.x, dz = m.pos.z - o.z;
    const d = Math.hypot(dx, dz);
    if (d >= BODY || Math.abs(m.pos.y - o.y) > 60) continue;
    const k = ((BODY - d) * 9) / Math.max(d, 0.5);
    m.vel.x += d < 0.5 ? BODY : dx * k * 0.5;
    m.vel.z += dz * k * 0.5;
  }

  mover.move(m, cmd, armoryMaxSpeed(p.armory));
  weapons.step(p.armory, m, cmd, ctx.busy ? -1 : cmd.slot, p.id, events);
  cmd.forward = wasForward; cmd.side = wasSide; cmd.buttons = wasButtons;
}

const clampAxis = (v: number) => (v > 1 ? 1 : v < -1 ? -1 : v || 0);
