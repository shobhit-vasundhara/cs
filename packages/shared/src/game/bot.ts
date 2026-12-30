import { type Vec3, vec3 } from '../math/vec3.ts';
import { Rng } from '../math/rng.ts';
import { TICK_DT } from '../config/movement.ts';
import { Btn, type UserCmd } from '../movement/usercmd.ts';
import { type GrenadeId, WEAPONS, type WeaponId } from '../weapons/defs.ts';
import { RULES, type TeamId } from './rules.ts';
import type { GameSim, SimPlayer } from './sim.ts';

export type BotDifficulty = 'easy' | 'normal' | 'hard';

interface Skill {
  reaction: [number, number];
  /** Initial aim error (deg) when a target is acquired; decays over time. */
  aimError: number;
  /** Error decay rate (1/s). */
  settle: number;
  /** Aim error (deg) that never settles; a new one with every burst. */
  wobble: number;
  /** How far (s) the aim trails behind someone who moves. */
  lag: number;
  /** Pause between bursts (s). */
  rest: [number, number];
  /** Most health one bullet takes, so that nobody dies to a single lucky shot. */
  maxHit: number;
  turnSpeed: number;
  headshotChance: number;
  burst: [number, number];
  fireCone: number;
  /** Share of recoil the bot compensates. */
  recoil: number;
}

const SKILL: Record<BotDifficulty, Skill> = {
  easy: { reaction: [0.9, 1.4], aimError: 11, settle: 1.4, wobble: 2.2, lag: 0.18, rest: [0.6, 1.1], maxHit: 18, turnSpeed: 220, headshotChance: 0, burst: [2, 3], fireCone: 4, recoil: 0.3 },
  normal: { reaction: [0.6, 0.95], aimError: 8, settle: 2.1, wobble: 1.35, lag: 0.11, rest: [0.45, 0.85], maxHit: 24, turnSpeed: 320, headshotChance: 0, burst: [2, 4], fireCone: 2.5, recoil: 0.45 },
  hard: { reaction: [0.35, 0.55], aimError: 5, settle: 3, wobble: 0.9, lag: 0.07, rest: [0.3, 0.55], maxHit: 32, turnSpeed: 560, headshotChance: 0.12, burst: [3, 5], fireCone: 1.8, recoil: 0.7 },
};

/** Most health one bullet from a bot takes. */
export const botMaxHit = (d: BotDifficulty): number => SKILL[d].maxHit;

const SIGHT_RANGE = 3500;
const FOV_COS = Math.cos((70 * Math.PI) / 180);

/**
 * Bot: plays the objective (take a site, plant, defend, retake, defuse) or
 * roams in deathmatch, walking nav-grid paths. It reacts after a human-like
 * delay, turns at limited speed with a decaying aim error, and emits ordinary
 * UserCmds, so it obeys the same movement and weapon rules as a player.
 */
export class BotBrain {
  private readonly rng: Rng;
  private target = -1;
  private reactAt = 0;
  private errYaw = 0;
  private errPitch = 0;
  private wobYaw = 0;
  private wobPitch = 0;
  private aimHead = false;
  private burstLeft = 0;
  private burstClip = 0;
  private nextBurstAt = 0;
  private readonly lastPos = vec3();
  private stuck = 0;
  private alertUntil = 0;
  private attacker = -1;
  private crouchFire = false;
  private pulse = false;
  private path: Vec3[] = [];
  private goal: Vec3 | null = null;
  private watchYaw = 0;
  private repathAt = 0;
  private holdUntil = 0;
  private holdYaw = 0;
  private strafe = 1;
  private strafeAt = 0;
  private readonly lastSeen = vec3();
  private lastSeenAt = -99;
  private throwAt = -99;
  private throwWhat: GrenadeId = 'he';
  private readonly throwTo = vec3();
  /** One smoke each round, for the bomb site. */
  private smoked = false;
  private side = 0;
  private readonly salt: number;
  private readonly eye = vec3();
  private readonly tgt = vec3();

  constructor(seed: number) {
    this.rng = new Rng(seed);
    this.salt = seed & 0xffff;
  }

  reset(): void {
    this.target = -1;
    this.path = [];
    this.goal = null;
    this.burstLeft = 0;
    this.holdUntil = 0;
    this.lastSeenAt = -99;
    this.throwAt = -99;
    this.smoked = false;
    this.side = this.rng.next();
  }

  onDamaged(attacker: number, time: number): void {
    this.attacker = attacker;
    this.alertUntil = time + 3;
  }

  pickGun(team: TeamId): WeaponId {
    const r = this.rng.next();
    return r < 0.3 ? 'mp5' : team === 'T' ? 'ak47' : 'm4a1';
  }

  buy(sim: GameSim, me: SimPlayer): void {
    const rifle: WeaponId = me.team === 'T' ? 'ak47' : 'm4a1';
    if (!me.armory.slots[0]) {
      const eco = me.money < 2400 && sim.match.round > 2;
      if (me.money >= WEAPONS[rifle].price + 650) sim.buy(me, rifle);
      else if (!eco && me.money >= 2150) sim.buy(me, 'mp5');
    }
    if (me.money >= 1000) sim.buy(me, 'vesthelm'); else sim.buy(me, 'vest');
    if (me.team === 'CT' && me.money > 800) sim.buy(me, 'kit');
    if (me.money > 700 && this.rng.next() < 0.6) sim.buy(me, 'he');
    if (me.money > 700 && this.rng.next() < 0.5) sim.buy(me, 'flash');
    if (me.money > 900 && this.rng.next() < 0.4) sim.buy(me, 'smoke');
  }

  think(sim: GameSim, me: SimPlayer, cmd: UserCmd): void {
    const skill = SKILL[sim.options.difficulty], t = sim.time;
    cmd.seq++;
    cmd.forward = cmd.side = 0;
    cmd.buttons = 0;
    const a = me.armory, blind = me.blindUntil > t + 0.4;
    const enemy = blind ? null : this.findTarget(sim, me);
    // Fight with the best loaded gun.
    if (a.active !== 3 || !a.primed) {
      const primaryDry = a.slots[0] && a.slots[0].clip === 0 && a.slots[0].reserve === 0;
      const want = a.slots[0] && !primaryDry ? 0 : a.slots[1] ? 1 : 2;
      if (a.active !== want && !(a.active === 3 && t < this.throwAt + 1.2)) cmd.slot = want;
    }
    const held = a.slots[a.active]!, def = WEAPONS[held.id];

    if (a.active === 3) this.throwNade(sim, me, cmd, skill);
    else if (enemy) this.fight(sim, me, enemy, cmd, skill, t);
    else {
      this.target = -1;
      this.burstLeft = 0;
      if (a.zoom > 0) this.tap(cmd, Btn.ATTACK2);
      if (def.magSize && held.clip < def.magSize * 0.4 && t > this.lastSeenAt + 1.5) cmd.buttons |= Btn.RELOAD;
      const moving = this.objective(sim, me, cmd, t);
      let look = this.holdYaw, pitch = 0;
      if (t < this.alertUntil && this.attacker >= 0 && sim.byId(this.attacker)) {
        const at = sim.byId(this.attacker)!.move.pos;
        look = yawTo(me.move.pos, at);
      } else if (t < this.lastSeenAt + 2.5) look = yawTo(me.move.pos, this.lastSeen);
      else if (moving && this.path.length) look = yawTo(me.move.pos, this.path[Math.min(this.path.length - 1, dist(me.move.pos, this.path[0]) < 120 ? 1 : 0)]);
      if (me.action) pitch = -50;
      me.yaw = approachAngle(me.yaw, look, skill.turnSpeed * 0.6 * TICK_DT);
      me.pitch = approach(me.pitch, pitch, 120 * TICK_DT);
      // Lost sight of someone nearby: consider a grenade over the corner.
      if (this.target < 0 && t > this.lastSeenAt + 0.5 && t < this.lastSeenAt + 0.6 && a.nades[0] + a.nades[1] > 0 && this.rng.next() < 0.25) this.ready(cmd, a.nades[0] ? 'he' : 'flash', this.lastSeen, t);
      else this.cover(sim, me, cmd, t);
    }
    cmd.yaw = me.yaw;
    cmd.pitch = me.pitch;
  }

  private fight(sim: GameSim, me: SimPlayer, enemy: SimPlayer, cmd: UserCmd, skill: Skill, t: number): void {
    const held = me.armory.slots[me.armory.active]!, def = WEAPONS[held.id], em = enemy.move;
    if (this.target !== enemy.id) {
      this.target = enemy.id;
      this.reactAt = t + this.rng.range(skill.reaction[0], skill.reaction[1]) * (t < this.alertUntil ? 0.8 : 1);
      this.wobble(skill);
      this.errYaw = this.rng.range(-1, 1) * skill.aimError;
      this.errPitch = this.rng.range(-0.6, 0.6) * skill.aimError;
      this.aimHead = this.rng.next() < skill.headshotChance;
      this.crouchFire = sim.options.difficulty !== 'easy' && this.rng.next() < 0.25;
    }
    this.lastSeen.x = em.pos.x; this.lastSeen.y = em.pos.y; this.lastSeen.z = em.pos.z;
    this.lastSeenAt = t;
    this.tgt.x = em.pos.x - em.vel.x * skill.lag;
    this.tgt.y = em.pos.y + (this.aimHead ? (em.ducked ? 41 : 63.5) : em.ducked ? 32 : 50);
    this.tgt.z = em.pos.z - em.vel.z * skill.lag;
    sim.eyePos(me, this.eye);
    const flat = dist(this.tgt, this.eye);
    const wantYaw = yawTo(this.eye, this.tgt) - me.armory.punchYaw * skill.recoil;
    const wantPitch = (Math.atan2(this.tgt.y - this.eye.y, flat) * 180) / Math.PI - me.armory.punchPitch * skill.recoil;
    const decay = Math.exp(-skill.settle * TICK_DT);
    this.errYaw *= decay;
    this.errPitch *= decay;
    me.yaw = approachAngle(me.yaw, wantYaw + this.errYaw + this.wobYaw, skill.turnSpeed * TICK_DT);
    me.pitch = clamp(approach(me.pitch, wantPitch + this.errPitch + this.wobPitch, skill.turnSpeed * TICK_DT), -89, 89);

    const awp = def.model.kind === 'sniper';
    if (awp && me.armory.zoom === 0 && flat > 300 && me.armory.time >= me.armory.nextAttack) this.tap(cmd, Btn.ATTACK2);
    const off = Math.abs(angleDiff(me.yaw, wantYaw)) + Math.abs(me.pitch - wantPitch);
    const speed = Math.hypot(me.move.vel.x, me.move.vel.z);
    const ready = sim.options.botsShoot && t >= this.reactAt && off < skill.fireCone + 600 / Math.max(flat, 200) && (!awp || (speed < 20 && (me.armory.zoom > 0 || flat < 300)));
    if (held.id === 'knife') { this.walkTo(me, em.pos, cmd); if (flat < 60) cmd.buttons |= Btn.ATTACK; return; }
    // Count a burst by the rounds that left the gun, not by the ticks the trigger was down.
    if (this.burstLeft > 0 && held.clip < this.burstClip) {
      this.burstLeft -= this.burstClip - held.clip;
      if (this.burstLeft <= 0) { this.nextBurstAt = t + this.rng.range(skill.rest[0], skill.rest[1]); this.wobble(skill); }
    }
    this.burstClip = held.clip;
    if (ready && held.clip > 0) {
      if (this.burstLeft <= 0 && t >= this.nextBurstAt) this.burstLeft = def.semi ? this.rng.int(2, 4) : flat < 250 ? skill.burst[1] : this.rng.int(skill.burst[0], skill.burst[1]);
      if (this.burstLeft > 0) {
        this.pulse = !this.pulse;
        if (!def.semi || this.pulse) cmd.buttons |= Btn.ATTACK;
        if (this.crouchFire) cmd.buttons |= Btn.DUCK;
        return;
      }
    }
    if (held.clip === 0) cmd.buttons |= Btn.RELOAD;
    if (awp && t >= this.reactAt) return;
    // Side-step between bursts, reversing at random.
    if (t > this.strafeAt) { this.strafe = -this.strafe; this.strafeAt = t + this.rng.range(0.35, 0.9); }
    cmd.side = this.strafe;
    if (this.stuckTicks(me) > 12) { this.strafe = -this.strafe; this.stuck = 0; }
  }

  private wobble(skill: Skill): void {
    this.wobYaw = this.rng.range(-1, 1) * skill.wobble;
    this.wobPitch = this.rng.range(-0.5, 0.5) * skill.wobble;
  }

  private ready(cmd: UserCmd, what: GrenadeId, at: Vec3, t: number): void {
    this.throwWhat = what;
    this.throwTo.x = at.x; this.throwTo.y = at.y; this.throwTo.z = at.z;
    this.throwAt = t;
    cmd.slot = 3;
  }

  /** Smoke on the bomb site before planting or defusing there, when it is in view and not covered yet. */
  private cover(sim: GameSim, me: SimPlayer, cmd: UserCmd, t: number): void {
    const m = sim.match, b = m.bomb, a = me.armory;
    if (this.smoked || !a.nades[2] || m.mode !== 'bomb' || (sim.tick + me.id) % 15) return;
    if (!(m.phase === 'planted' && me.team === 'CT') && !(m.phase === 'live' && me.team === 'T' && b.state === 'carried')) return;
    const z = sim.map.bombsites![sim.plan], at = m.phase === 'planted' ? vec3(b.x, b.y, b.z) : vec3((z.min.x + z.max.x) / 2, z.min.y, (z.min.z + z.max.z) / 2), d = dist(me.move.pos, at);
    if (d < 220 || d > 540 || sim.smokes.some((s) => dist(s.pos, at) < 200) || !sim.canSee(sim.eyePos(me, this.eye), vec3(at.x, at.y + 40, at.z))) return;
    this.smoked = true;
    this.ready(cmd, 'smoke', at, t);
  }

  private throwNade(sim: GameSim, me: SimPlayer, cmd: UserCmd, skill: Skill): void {
    // Another kind lies on top: go on to the next.
    if (me.armory.slots[3]!.id !== this.throwWhat && !me.armory.primed) { if (sim.tick % 6 === 0) cmd.slot = 3; this.throwAt = sim.time; return; }
    const d = dist(me.move.pos, this.throwTo);
    me.yaw = approachAngle(me.yaw, yawTo(me.move.pos, this.throwTo), skill.turnSpeed * TICK_DT);
    // Smoke is tossed underhand, which lands 200 to 520 units away: about 400 when held level.
    const toss = this.throwWhat === 'smoke', pitch = toss ? clamp((d - 409) / (d < 409 ? 5.5 : 3.8), -38, 30) : clamp(d / 45, 5, 35);
    me.pitch = approach(me.pitch, pitch, 200 * TICK_DT);
    if (sim.time > this.throwAt + 0.65 && sim.time < this.throwAt + 0.95) cmd.buttons |= toss ? Btn.ATTACK2 : Btn.ATTACK;
  }

  /** Decide where to go; returns true while walking. */
  private objective(sim: GameSim, me: SimPlayer, cmd: UserCmd, t: number): boolean {
    const m = sim.match, b = m.bomb, pos = me.move.pos;
    if (m.phase === 'freeze') { this.holdYaw = me.yaw; return false; }
    let goal: Vec3 | null = null, hold = 5;

    if (m.mode === 'bomb') {
      const site = sim.map.bombsites!;
      const spot = (k: 'A' | 'B') => {
        const z = site[k], fx = 0.25 + 0.5 * frac(this.side * 7.3), fz = 0.25 + 0.5 * frac(this.side * 13.7);
        return vec3(z.min.x + (z.max.x - z.min.x) * fx, z.min.y, z.min.z + (z.max.z - z.min.z) * fz);
      };
      if (b.state === 'planted') {
        const bp = vec3(b.x, b.y, b.z);
        if (me.team === 'CT') {
          const closest = sim.players.filter((p) => p.alive && p.team === 'CT').sort((x, y) => dist(x.move.pos, bp) - dist(y.move.pos, bp))[0];
          if (closest === me || dist(pos, bp) > 500) {
            if (dist(pos, bp) < RULES.defuseRange - 14 && t > this.lastSeenAt + 0.8) { cmd.buttons |= Btn.USE; this.holdYaw = yawTo(pos, bp); return false; }
            goal = bp; hold = 0;
          } else goal = vec3(b.x + (this.side - 0.5) * 420, b.y, b.z + (frac(this.side * 9) - 0.5) * 420);
        } else goal = vec3(b.x + (this.side - 0.5) * 700, b.y, b.z + (frac(this.side * 9) - 0.5) * 700);
      } else if (me.team === 'T') {
        if (b.state === 'dropped') { goal = this.side < 0.6 ? vec3(b.x, b.y, b.z) : spot(sim.plan); hold = 0; }
        else if (b.carrier === me.id) {
          if (sim.siteAt(pos) && dist(pos, spot(sim.plan)) < 260 && t > this.lastSeenAt + 1) { cmd.buttons |= Btn.USE; this.holdYaw = me.yaw; return false; }
          // Follow the group in, not ahead of it.
          if (t < m.endsAt - RULES.round + 2.5) { this.holdYaw = me.yaw; return false; }
          goal = spot(sim.plan); hold = 0;
        } else goal = spot(sim.plan);
      } else goal = this.side < 0.42 ? spot('A') : this.side < 0.84 ? spot('B') : sim.map.hotspots![0];
    }

    if (t < this.holdUntil && !(goal && this.goal && dist(goal, this.goal) > 200)) { this.scan(t); return false; }
    if (!goal) {
      if (this.goal && this.path.length) goal = this.goal;
      else {
        const spots = sim.map.hotspots ?? sim.map.spawns.map((s) => s.pos);
        goal = spots[this.rng.int(0, spots.length - 1)];
        hold = this.rng.range(0, 2.5);
      }
    }
    if (!this.goal || dist(goal, this.goal) > 60 || (!this.path.length && dist(pos, goal) > 90)) {
      if (t < this.repathAt || sim.pathsLeft < 1) return false;
      sim.pathsLeft--;
      this.repathAt = t + 0.6;
      this.goal = goal;
      // The attackers take one route together; everyone else spreads out.
      const salt = (m.mode === 'bomb' && me.team === 'T' && b.state !== 'planted' ? 0 : this.salt) + sim.match.round * 31;
      this.path = sim.nav.path(pos, goal, (n) => 1 + 0.8 * hash((n >> 5) * 7919 + salt)) ?? [];
    }
    while (this.path.length && dist(pos, this.path[0]) < (this.path.length > 1 ? 34 : 24)) this.path.shift();
    if (!this.path.length) {
      this.holdUntil = t + hold * this.rng.range(0.6, 1.6);
      this.holdYaw = this.watchYaw = me.yaw;
      // Defenders watch the way the attackers will come, not the way they walked in.
      if (m.mode === 'bomb' && me.team === 'CT' && b.state !== 'planted') {
        const way = sim.nav.path(pos, sim.map.spawns.find((s) => s.team === 'T')!.pos);
        const at = way?.find((w) => dist(w, pos) > 250);
        if (at) this.holdYaw = this.watchYaw = yawTo(pos, at);
      }
      return false;
    }
    this.walkTo(me, this.path[0], cmd);
    const s = this.stuckTicks(me);
    if (s === 25) cmd.buttons |= Btn.JUMP;
    if (s > 50) { this.path = []; this.goal = null; this.stuck = 0; }
    return true;
  }

  private scan(t: number): void {
    if (t > this.strafeAt) { this.holdYaw = this.watchYaw + this.rng.range(-55, 55); this.strafeAt = t + this.rng.range(0.8, 2); }
  }

  private walkTo(me: SimPlayer, to: Vec3, cmd: UserCmd): void {
    const dx = to.x - me.move.pos.x, dz = to.z - me.move.pos.z, d = Math.hypot(dx, dz) || 1;
    const y = (me.yaw * Math.PI) / 180;
    cmd.forward = (dx * -Math.sin(y) + dz * -Math.cos(y)) / d;
    cmd.side = (dx * Math.cos(y) + dz * -Math.sin(y)) / d;
  }

  private stuckTicks(me: SimPlayer): number {
    const moved = dist(me.move.pos, this.lastPos);
    this.lastPos.x = me.move.pos.x; this.lastPos.z = me.move.pos.z;
    return (this.stuck = moved < 0.4 ? this.stuck + 1 : 0);
  }

  /** Press a button on alternate ticks so it registers as separate clicks. */
  private tap(cmd: UserCmd, b: number): void {
    this.pulse = !this.pulse;
    if (this.pulse) cmd.buttons |= b;
  }

  private findTarget(sim: GameSim, me: SimPlayer): SimPlayer | null {
    sim.eyePos(me, this.eye);
    const y = (me.yaw * Math.PI) / 180, fx = -Math.sin(y), fz = -Math.cos(y);
    const range = SIGHT_RANGE;
    let best: SimPlayer | null = null, bestD = range;
    for (const q of sim.players) {
      if (!q.alive || q.team === me.team || q.protectedUntil > sim.time) continue;
      const dx = q.move.pos.x - me.move.pos.x, dz = q.move.pos.z - me.move.pos.z, d = Math.hypot(dx, dz);
      if (d > bestD) continue;
      const known = q.id === this.target || (q.id === this.attacker && sim.time < this.alertUntil);
      if (!known && d > 60 && (dx * fx + dz * fz) / d < FOV_COS) continue;
      this.tgt.x = q.move.pos.x;
      this.tgt.z = q.move.pos.z;
      this.tgt.y = q.move.pos.y + (q.move.ducked ? 44 : 62);
      let vis = sim.canSee(this.eye, this.tgt);
      if (!vis) {
        this.tgt.y = q.move.pos.y + (q.move.ducked ? 30 : 48);
        vis = sim.canSee(this.eye, this.tgt);
      }
      if (vis) { best = q; bestD = d; }
    }
    return best;
  }
}

const dist = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);
const yawTo = (a: Vec3, b: Vec3) => (Math.atan2(-(b.x - a.x), -(b.z - a.z)) * 180) / Math.PI;
const frac = (v: number) => v - Math.floor(v);
const hash = (n: number) => frac(Math.sin(n) * 43758.5453);
const approach = (v: number, to: number, step: number) => (v < to ? Math.min(to, v + step) : Math.max(to, v - step));
const angleDiff = (a: number, b: number) => ((((b - a + 540) % 360) + 360) % 360) - 180;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

function approachAngle(a: number, b: number, step: number): number {
  const d = angleDiff(a, b), r = Math.abs(d) <= step ? b : a + Math.sign(d) * step;
  return ((r % 360) + 360) % 360;
}
