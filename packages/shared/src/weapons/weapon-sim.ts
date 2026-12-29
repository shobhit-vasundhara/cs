import { Rng, sharedSeed } from '../math/rng.ts';
import { type Vec3, vec3, set } from '../math/vec3.ts';
import { Btn, type UserCmd } from '../movement/usercmd.ts';
import type { PlayerMoveState } from '../movement/pmove.ts';
import { WEAPONS, GRENADES, type GrenadeId, type WeaponDef, type WeaponId, type Kick, type Slot } from './defs.ts';

export interface HeldWeapon {
  id: WeaponId;
  clip: number;
  reserve: number;
}

/** Everything about a player's weapons that the simulation needs. Plain data (serialisable). */
export interface ArmoryState {
  slots: [HeldWeapon | null, HeldWeapon | null, HeldWeapon | null, HeldWeapon | null, HeldWeapon | null];
  /** Grenades carried, indexed like GRENADES. slots[3] is the one in hand. */
  nades: [number, number, number];
  /** Pin pulled: thrown when the button is released. 1 = overhand, 2 = lob. */
  primed: 0 | 1 | 2;
  /** Slot to return to after the last grenade is thrown. */
  lastSlot: Slot;
  active: Slot;
  /** Sim clock, seconds. */
  time: number;
  nextAttack: number;
  deployEnd: number;
  /** 0 when not reloading. */
  reloadEnd: number;
  shotsFired: number;
  decreaseShotsAt: number;
  accuracy: number;
  lastFire: number;
  /** Semi-auto trigger must be released between shots. */
  triggerHeld: boolean;
  /** Recoil view punch, degrees. Pitch positive = up. */
  punchPitch: number;
  punchYaw: number;
  kickDir: 1 | -1;
  /** 0 none, 1/2 zoom levels (AWP). */
  zoom: 0 | 1 | 2;
  /** Zoom level to restore after the bolt cycles. */
  resumeZoom: 0 | 1 | 2;
  /** Buttons of the previous tick, for press edges. */
  oldButtons: number;
}

export function createArmory(): ArmoryState {
  return {
    slots: [null, null, { id: 'knife', clip: 0, reserve: 0 }, null, null], nades: [0, 0, 0], primed: 0, lastSlot: 2,
    active: 2, time: 0, nextAttack: 0, deployEnd: 0, reloadEnd: 0,
    shotsFired: 0, decreaseShotsAt: 0, accuracy: 0.2, lastFire: 0, triggerHeld: false,
    punchPitch: 0, punchYaw: 0, kickDir: 1, zoom: 0, resumeZoom: 0, oldButtons: 0,
  };
}

export function giveWeapon(a: ArmoryState, id: WeaponId, select = true): void {
  const def = WEAPONS[id];
  if (def.model.kind === 'grenade') {
    const i = GRENADES.indexOf(id as GrenadeId);
    a.nades[i] = Math.min(def.model.maxCarry, a.nades[i] + 1);
    if (!a.slots[3]) a.slots[3] = { id, clip: 0, reserve: 0 };
    if (select) selectSlot(a, 3, true);
    return;
  }
  a.slots[def.slot] = { id, clip: def.magSize, reserve: def.reserveMax };
  if (select) selectSlot(a, def.slot, true);
}

export function activeDef(a: ArmoryState): WeaponDef {
  return WEAPONS[a.slots[a.active]!.id];
}

/** Ground speed limit for movement given the held weapon (and scope). */
export function armoryMaxSpeed(a: ArmoryState): number {
  const def = activeDef(a);
  if (def.model.kind === 'sniper' && a.zoom > 0) return def.model.scopedSpeed;
  return def.maxSpeed;
}

export function selectSlot(a: ArmoryState, slot: Slot, force = false): boolean {
  if (slot === 3 && a.active === 3 && !force) {
    // Pressing the grenade key again cycles through the types carried.
    const cur = GRENADES.indexOf(a.slots[3]!.id as GrenadeId);
    let k = 1;
    while (k < 3 && a.nades[(cur + k) % 3] === 0) k++;
    if (k === 3) return false;
    a.slots[3] = { id: GRENADES[(cur + k) % 3], clip: 0, reserve: 0 };
    force = true;
  }
  if (!a.slots[slot] || (slot === a.active && !force)) return false;
  if (a.active !== slot && a.active < 3) a.lastSlot = a.active;
  a.active = slot;
  a.primed = 0;
  const def = activeDef(a);
  a.deployEnd = a.time + def.deployTime;
  a.nextAttack = a.deployEnd;
  a.reloadEnd = 0;
  a.shotsFired = 0;
  a.zoom = 0;
  a.resumeZoom = 0;
  a.accuracy = def.model.kind === 'spray' ? def.model.initial : def.model.kind === 'pistol' ? def.model.max : 0;
  return true;
}

export type WeaponEvent =
  | { type: 'fire'; weapon: WeaponId; dirs: Vec3[]; spread: number }
  | { type: 'melee'; weapon: WeaponId; dir: Vec3; range: number; damage: number; stab: boolean; backstabMult: number }
  | { type: 'dryfire'; weapon: WeaponId }
  | { type: 'reload'; weapon: WeaponId; duration: number }
  | { type: 'reloaded'; weapon: WeaponId }
  | { type: 'deploy'; weapon: WeaponId }
  | { type: 'zoom'; level: number }
  | { type: 'pin'; weapon: WeaponId }
  | { type: 'throw'; weapon: GrenadeId; dir: Vec3; lob: boolean };

/** Best remaining weapon after losing the active one. */
export function fallbackSlot(a: ArmoryState): Slot {
  if (a.slots[a.lastSlot]) return a.lastSlot;
  return a.slots[0] ? 0 : a.slots[1] ? 1 : 2;
}

/** Current cone of fire for the held weapon: used by the shot itself and by the crosshair. */
export function currentSpread(a: ArmoryState, move: PlayerMoveState): number {
  const m = activeDef(a).model;
  const speed = Math.hypot(move.vel.x, move.vel.z), air = !move.onGround, ducked = move.ducked;
  if (m.kind === 'spray') {
    const acc = a.shotsFired === 0 ? m.initial : Math.min(m.max, a.shotsFired ** m.power / m.divisor + m.offset);
    const st = air ? m.air : speed > m.moveThreshold ? m.moving : ducked ? m.ducked : m.standing;
    return st[0] + st[1] * acc;
  }
  if (m.kind === 'pistol') return (air ? m.air : speed > 5 ? m.moving : ducked ? m.ducked : m.standing) * (1 - a.accuracy);
  if (m.kind === 'sniper') {
    return (air ? m.air : speed > 140 ? m.fastMoving : speed > 10 ? m.slowMoving : ducked ? m.ducked : m.standing) + (a.zoom === 0 ? m.unscopedPenalty : 0);
  }
  return 0;
}

/**
 * Deterministic per-tick weapon logic: deploy, reload, fire gating, ammo,
 * accuracy, spread and recoil. Emits events; damage is resolved elsewhere
 * (authoritatively) from the emitted shot directions.
 */
export class WeaponSim {
  private readonly rng = new Rng();
  private readonly fwd = vec3();
  private readonly right = vec3();
  private readonly up = vec3();

  /**
   * @param wantSlot slot requested this tick (-1 for none).
   * @param playerId used to seed shared spread randomness.
   */
  step(a: ArmoryState, move: PlayerMoveState, cmd: UserCmd, wantSlot: number, playerId: number, events: WeaponEvent[]): void {
    a.time += cmd.dt;
    dropPunch(a, cmd.dt);

    if (wantSlot >= 0 && wantSlot <= 4 && selectSlot(a, wantSlot as Slot)) {
      events.push({ type: 'deploy', weapon: a.slots[a.active]!.id });
    }

    const held = a.slots[a.active]!;
    const def = WEAPONS[held.id];
    const pressed = cmd.buttons & ~a.oldButtons;
    a.oldButtons = cmd.buttons;

    // Reload completion.
    if (a.reloadEnd > 0 && a.time >= a.reloadEnd) {
      const take = Math.min(def.magSize - held.clip, held.reserve);
      held.clip += take;
      held.reserve -= take;
      a.reloadEnd = 0;
      a.shotsFired = 0;
      events.push({ type: 'reloaded', weapon: held.id });
    }

    // Bolt cycled: restore scope.
    if (a.resumeZoom && a.time >= a.nextAttack && a.reloadEnd === 0) {
      a.zoom = a.resumeZoom;
      a.resumeZoom = 0;
      events.push({ type: 'zoom', level: a.zoom });
    }

    const deployed = a.time >= a.deployEnd;

    if (def.model.kind === 'grenade') {
      this.stepGrenade(a, held.id as GrenadeId, cmd, deployed, events);
      return;
    }
    if (def.model.kind === 'bomb') return; // Planting is a game rule: see GameSim.

    if (pressed & Btn.RELOAD) this.tryReload(a, def, held, events);

    // Secondary attack: scope / knife stab.
    if (pressed & Btn.ATTACK2 && deployed && a.reloadEnd === 0) {
      if (def.model.kind === 'sniper' && a.time >= a.nextAttack - def.cycle + 0.3) {
        a.zoom = ((a.zoom + 1) % 3) as 0 | 1 | 2;
        a.resumeZoom = 0;
        events.push({ type: 'zoom', level: a.zoom });
      } else if (def.model.kind === 'melee' && a.time >= a.nextAttack) {
        const m = def.model.stab;
        this.aim(a, cmd);
        events.push({ type: 'melee', weapon: held.id, dir: vec3(this.fwd.x, this.fwd.y, this.fwd.z), range: m.range, damage: m.damage, stab: true, backstabMult: m.backstabMultiplier });
        a.nextAttack = a.time + m.cycle;
      }
    }

    if (cmd.buttons & Btn.ATTACK) {
      if (deployed && a.reloadEnd === 0 && a.time >= a.nextAttack && !(def.semi && a.triggerHeld)) {
        if (def.model.kind === 'melee') {
          const m = def.model.slash;
          this.aim(a, cmd);
          events.push({ type: 'melee', weapon: held.id, dir: vec3(this.fwd.x, this.fwd.y, this.fwd.z), range: m.range, damage: m.damage, stab: false, backstabMult: 1 });
          a.nextAttack = a.time + m.cycleHit;
        } else if (held.clip <= 0) {
          if (!this.tryReload(a, def, held, events)) {
            events.push({ type: 'dryfire', weapon: held.id });
            a.nextAttack = a.time + 0.2;
          }
        } else {
          this.fire(a, def, held, move, cmd, playerId, events);
        }
        a.triggerHeld = true;
      }
    } else {
      a.triggerHeld = false;
      // CS: shots-fired counter bleeds off while the trigger is up.
      if (a.shotsFired > 0 && a.time > a.decreaseShotsAt) {
        a.decreaseShotsAt = a.time + 0.0225;
        a.shotsFired--;
      }
    }
  }

  private stepGrenade(a: ArmoryState, id: GrenadeId, cmd: UserCmd, deployed: boolean, events: WeaponEvent[]): void {
    const down = cmd.buttons & (Btn.ATTACK | Btn.ATTACK2);
    if (!a.primed) {
      if (down && deployed && a.time >= a.nextAttack) {
        a.primed = cmd.buttons & Btn.ATTACK ? 1 : 2;
        a.nextAttack = a.time + 0.25; // time to pull the pin
        events.push({ type: 'pin', weapon: id });
      }
      return;
    }
    if (down || a.time < a.nextAttack) return;
    this.aim(a, cmd);
    events.push({ type: 'throw', weapon: id, dir: vec3(this.fwd.x, this.fwd.y, this.fwd.z), lob: a.primed === 2 });
    a.primed = 0;
    const i = GRENADES.indexOf(id);
    a.nades[i]--;
    if (a.nades[i] > 0) { selectSlot(a, 3, true); return; }
    const next = GRENADES.findIndex((_, k) => a.nades[k] > 0);
    a.slots[3] = next >= 0 ? { id: GRENADES[next], clip: 0, reserve: 0 } : null;
    selectSlot(a, fallbackSlot(a), true);
    events.push({ type: 'deploy', weapon: a.slots[a.active]!.id });
  }

  private tryReload(a: ArmoryState, def: WeaponDef, held: HeldWeapon, events: WeaponEvent[]): boolean {
    if (def.magSize === 0 || a.reloadEnd > 0 || held.clip >= def.magSize || held.reserve <= 0) return false;
    if (a.time < a.deployEnd) return false;
    a.reloadEnd = a.time + def.reloadTime;
    a.nextAttack = a.reloadEnd;
    if (a.zoom) { a.zoom = 0; events.push({ type: 'zoom', level: 0 }); }
    a.resumeZoom = 0;
    events.push({ type: 'reload', weapon: held.id, duration: def.reloadTime });
    return true;
  }

  private fire(a: ArmoryState, def: WeaponDef, held: HeldWeapon, move: PlayerMoveState, cmd: UserCmd, playerId: number, events: WeaponEvent[]): void {
    const m = def.model;
    const speed = Math.hypot(move.vel.x, move.vel.z);
    const air = !move.onGround;
    const ducked = move.ducked;

    if (m.kind === 'pistol' && a.lastFire > 0) {
      a.accuracy -= (m.window - (a.time - a.lastFire)) * m.rate;
      a.accuracy = Math.min(m.max, Math.max(m.min, a.accuracy));
    }
    const spread = currentSpread(a, move);
    if (m.kind === 'spray') a.accuracy = a.shotsFired === 0 ? m.initial : Math.min(m.max, a.shotsFired ** m.power / m.divisor + m.offset);
    a.shotsFired++;

    held.clip--;
    a.lastFire = a.time;
    a.nextAttack = a.time + def.cycle;
    a.decreaseShotsAt = a.time + 0.4;

    // Bullet direction: view + punch, then shared-random spread (two-sample triangular, like GoldSrc).
    this.aim(a, cmd);
    this.rng.seed(sharedSeed(playerId, cmd.seq));
    const x = this.rng.range(-0.5, 0.5) + this.rng.range(-0.5, 0.5);
    const y = this.rng.range(-0.5, 0.5) + this.rng.range(-0.5, 0.5);
    const d = vec3(
      this.fwd.x + x * spread * this.right.x + y * spread * this.up.x,
      this.fwd.y + x * spread * this.right.y + y * spread * this.up.y,
      this.fwd.z + x * spread * this.right.z + y * spread * this.up.z,
    );
    const len = Math.hypot(d.x, d.y, d.z);
    d.x /= len; d.y /= len; d.z /= len;
    events.push({ type: 'fire', weapon: held.id, dirs: [d], spread });

    // Recoil after the shot (affects the next one), as in CS.
    if (m.kind === 'spray') {
      const k = air ? m.kick.air : speed > 5 ? m.kick.moving : ducked ? m.kick.ducked : m.kick.standing;
      this.kick(a, k);
    } else if (m.kind === 'pistol' || m.kind === 'sniper') {
      a.punchPitch += m.punch;
    }

    if (m.kind === 'sniper' && a.zoom > 0) {
      a.resumeZoom = a.zoom;
      a.zoom = 0;
      events.push({ type: 'zoom', level: 0 });
    }
  }

  /** CS 1.6 KickBack. */
  private kick(a: ArmoryState, k: Kick): void {
    const [upBase, latBase, upMod, latMod, upMax, latMax, dirChange] = k;
    let up: number, lat: number;
    if (a.shotsFired === 1) {
      up = upBase;
      lat = latBase;
    } else {
      up = a.shotsFired * upMod + upBase;
      lat = a.shotsFired * latMod + latBase;
    }
    a.punchPitch += up;
    if (a.punchPitch > upMax) a.punchPitch = upMax;
    if (a.kickDir === 1) {
      a.punchYaw += lat;
      if (a.punchYaw > latMax) a.punchYaw = latMax;
    } else {
      a.punchYaw -= lat;
      if (a.punchYaw < -latMax) a.punchYaw = -latMax;
    }
    if (this.rng.int(0, dirChange) === 0) a.kickDir = a.kickDir === 1 ? -1 : 1;
  }

  /** Basis from view angles + punch. */
  private aim(a: ArmoryState, cmd: UserCmd): void {
    aimBasis(cmd.yaw + a.punchYaw, cmd.pitch + a.punchPitch, this.fwd, this.right, this.up);
  }
}

/** Forward/right/up for yaw/pitch in degrees (yaw 0 = -Z, pitch + = up). */
export function aimBasis(yawDeg: number, pitchDeg: number, fwd: Vec3, right: Vec3, up: Vec3): void {
  const y = (yawDeg * Math.PI) / 180, p = (pitchDeg * Math.PI) / 180;
  const sy = Math.sin(y), cy = Math.cos(y), sp = Math.sin(p), cp = Math.cos(p);
  set(fwd, -sy * cp, sp, -cy * cp);
  set(right, cy, 0, -sy);
  set(up, sy * sp, cp, cy * sp);
}

/** GoldSrc DropPunchAngle: punch decays toward zero, faster when large. */
function dropPunch(a: ArmoryState, dt: number): void {
  let len = Math.hypot(a.punchPitch, a.punchYaw);
  if (len === 0) return;
  const k = 1 / len;
  len -= (10 + len * 0.5) * dt;
  if (len < 0) len = 0;
  a.punchPitch *= len * k;
  a.punchYaw *= len * k;
}
