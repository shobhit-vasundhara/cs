import { type Vec3, vec3, copy } from '../math/vec3.ts';
import { Rng } from '../math/rng.ts';
import { TICK_DT } from '../config/movement.ts';
import { PlayerMover, createPlayerMoveState, type PlayerMoveState } from '../movement/pmove.ts';
import { Btn, createCmd, copyCmd, type UserCmd } from '../movement/usercmd.ts';
import { CollisionWorld, createTrace } from '../physics/world.ts';
import type { MapDef } from '../map/types.ts';
import { AMMO, HELMET_PRICE, GRENADES, BUY_ITEMS, WEAPONS, type BuyId, type GrenadeId, type HitGroup, type WeaponId } from '../weapons/defs.ts';
import { WeaponSim, createArmory, fallbackSlot, giveWeapon, selectSlot, type ArmoryState, type WeaponEvent } from '../weapons/weapon-sim.ts';
import { rayVsBody, type BodyHit } from '../weapons/hitbox.ts';
import { applyDamage } from '../weapons/damage.ts';
import { brushExit, penetrate } from '../weapons/penetration.ts';
import { stepPlayer, type StepContext } from './player-step.ts';
import { BotBrain, botMaxHit, type BotDifficulty } from './bot.ts';
import { NavGrid } from './nav.ts';
import { RULES, otherTeam, type GameMode, type MatchInfo, type RoundReason, type TeamId } from './rules.ts';

export type { TeamId } from './rules.ts';

/** Ticks of position history kept for lag compensation (~0.5 s). */
const HISTORY = 32;
/** A client may not shoot further into the past than this many ticks. */
export const MAX_REWIND = 15;
/** Unspent movement time a client may bank, in ticks: absorbs jitter, caps speed hacks. */
const MAX_BUDGET = 14;
/** Commands that may wait for the next tick, and for how many ticks in a row some may. */
const MAX_WAITING = 2, MAX_BEHIND = 30;

export interface SimPlayer {
  id: number;
  name: string;
  team: TeamId;
  isBot: boolean;
  /** Only watching: never spawns, on nobody's side. `team` is then the last or default side. */
  spec: boolean;
  /** Hosted match: ready to start. */
  ready: boolean;
  /** Hosted match: lost the connection. Keeps the seat, money and score, but does not spawn. */
  away: boolean;
  /** Round in whose freeze time the player was lost: coming back in the same one returns the gear. */
  keepRound: number;
  bot: BotBrain | null;
  move: PlayerMoveState;
  armory: ArmoryState;
  yaw: number;
  pitch: number;
  health: number;
  armor: number;
  helmet: boolean;
  kit: boolean;
  money: number;
  alive: boolean;
  /** Increments per spawn, so the client can tell a teleport from a misprediction. */
  spawnId: number;
  /** Where the player started the last times, newest first. */
  spots: Vec3[];
  diedAt: number;
  respawnAt: number;
  protectedUntil: number;
  blindUntil: number;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  shots: number;
  hits: number;
  ping: number;
  action: '' | 'plant' | 'defuse';
  actionStart: number;
  /** This buy phase's purchases, newest last. `undo` takes the item back, or refuses if it was used or lost. */
  bought: { id: BuyId; price: number; undo: () => boolean }[];
  /** Damage taken this life, by attacker id (assists). */
  hurtBy: Map<number, number>;
  queue: UserCmd[];
  budget: number;
  lastSeq: number;
  idleTicks: number;
  /** Ticks in a row that ended with commands left over. */
  behind: number;
  /** x, y, z, yaw, ducked, alive per tick. */
  hist: Float64Array;
  cmd: UserCmd;
}

export type GameEvent =
  | { type: 'shot'; shooter: number; weapon: WeaponId; origin: Vec3; end: Vec3 }
  | { type: 'impact'; shooter: number; pos: Vec3; normal: Vec3; material: string }
  | { type: 'damage'; attacker: number; victim: number; amount: number; group: HitGroup; pos: Vec3; dir: Vec3; weapon: WeaponId | 'fall' }
  | { type: 'kill'; killer: number; victim: number; assist: number; weapon: WeaponId | 'fall'; headshot: boolean; wall: boolean; blind: boolean; dir: Vec3 }
  | { type: 'melee'; player: number; stab: boolean }
  | { type: 'reload'; player: number; weapon: WeaponId; duration: number }
  | { type: 'throw'; player: number; weapon: GrenadeId }
  | { type: 'bounce'; pos: Vec3 }
  | { type: 'explode'; kind: GrenadeId | 'c4'; pos: Vec3; owner: number }
  | { type: 'blind'; player: number; dur: number }
  | { type: 'spawn'; player: number }
  | { type: 'bomb'; what: 'planted' | 'defused' | 'exploded' | 'picked' | 'dropped' | 'planting' | 'defusing'; player: number }
  | { type: 'round'; what: 'start' | 'live' | 'end' | 'half' | 'overtime' | 'over'; winner: TeamId | '' }
  | { type: 'pickup'; player: number; weapon: WeaponId };

/** Hits do not slow anyone below this, units a second. */
const TAG_SPEED = 120;

export interface Projectile { id: number; kind: GrenadeId; owner: number; pos: Vec3; vel: Vec3; at: number; resting: boolean }
export interface Smoke { pos: Vec3; from: number; until: number }

export interface SimOptions {
  mode: GameMode;
  difficulty: BotDifficulty;
  botsShoot: boolean;
  seed?: number;
}

export const SMOKE_RADIUS = 150;
export const SMOKE_TIME = 16;

/**
 * Authoritative match: movement, weapons with lag compensation and wall
 * penetration, grenades, bomb, economy and rounds. No I/O and no engine
 * imports: `Host` wraps it for the network, both in Node and in the page.
 */
export class GameSim {
  readonly world: CollisionWorld;
  readonly nav: NavGrid;
  readonly map: MapDef;
  players: SimPlayer[] = [];
  readonly projectiles: Projectile[] = [];
  smokes: Smoke[] = [];
  match: MatchInfo;
  /** Bumped whenever `match` changes. */
  matchVersion = 1;
  time = 0;
  tick = 0;
  /** Stay in warm-up even with players on both sides. */
  gate = false;
  /** Hosted match: 7 to 7 is not settled by a single round. */
  overtime = false;
  options: SimOptions;
  readonly rng: Rng;
  /** Site the T bots are going for this round. */
  plan: 'A' | 'B' = 'A';
  /** How far everyone moves on among the team's spawn points this round. */
  private turn = 0;

  private out: GameEvent[] = [];
  private readonly mover: PlayerMover;
  private readonly weapons = new WeaponSim();
  private readonly wevents: WeaponEvent[] = [];
  private readonly tr = createTrace();
  private readonly zero = vec3();
  private readonly hit: BodyHit = { t: 0, group: 'chest' };
  private readonly rw = { pos: vec3(), yaw: 0, ducked: false, alive: false };
  private readonly ctx: { frozen: boolean; busy: boolean; others: Vec3[] } = { frozen: false, busy: false, others: [] };
  private nextId = 1;
  private lossStreak = { T: 0, CT: 0 };

  constructor(map: MapDef, options: SimOptions, nav?: NavGrid) {
    this.map = map;
    this.options = options;
    this.rng = new Rng(options.seed ?? (Math.random() * 2 ** 31) | 0);
    this.world = new CollisionWorld(map.brushes);
    this.mover = new PlayerMover(this.world);
    this.nav = nav ?? new NavGrid(this.world, map.spawns.map((s) => s.pos));
    this.match = {
      mode: options.mode, phase: 'live', waiting: false, paused: false, pauseBy: '', pauseEnds: 0, endsAt: 0, buyUntil: 0, round: 0, scoreT: 0, scoreCT: 0, winner: '', reason: '', mvp: '',
      bomb: { state: 'none', carrier: -1, x: 0, y: 0, z: 0, site: '', at: 0 }, items: [],
    };
  }

  // ------------------------------------------------------------------ roster

  byId(id: number): SimPlayer | undefined {
    return this.players.find((p) => p.id === id);
  }

  addPlayer(name: string, team: TeamId, isBot: boolean, spec = false): SimPlayer {
    let id = 0;
    while (this.byId(id)) id++;
    const p: SimPlayer = {
      id, name, team, isBot, spec, ready: false, away: false, keepRound: -1, bought: [], bot: isBot ? new BotBrain((this.rng.next() * 1e9) | 0) : null,
      move: createPlayerMoveState(), armory: createArmory(), yaw: 0, pitch: 0, health: 0, armor: 0, helmet: false, kit: false,
      money: RULES.money.start, alive: false, spawnId: 0, spots: [], diedAt: this.time, respawnAt: this.time, protectedUntil: 0, blindUntil: 0,
      kills: 0, deaths: 0, assists: 0, headshots: 0, shots: 0, hits: 0, ping: 0, action: '', actionStart: 0, hurtBy: new Map(),
      queue: [], budget: MAX_BUDGET, lastSeq: 0, idleTicks: 0, behind: 0, hist: new Float64Array(HISTORY * 6), cmd: createCmd(),
    };
    this.players.push(p);
    if (this.match.mode === 'tdm' || this.match.phase === 'freeze') this.spawn(p);
    return p;
  }

  removePlayer(id: number): void {
    const p = this.byId(id);
    if (!p) return;
    if (p.alive) this.dropLoot(p);
    this.players = this.players.filter((q) => q !== p);
  }

  /** The player lost the connection: off the field, seat kept. */
  bench(p: SimPlayer): void {
    const frozen = p.alive && this.match.phase === 'freeze';
    p.keepRound = frozen ? this.match.round : -1;
    // The bomb has to stay in play; bought things wait for their owner.
    if (frozen) { if (p.armory.slots[4]) this.dropWeapon(p, 4, 0); } else if (p.alive) this.dropLoot(p);
    p.alive = false;
    p.away = true;
    p.action = '';
    p.queue.length = 0;
  }

  /** The player is back, with a new client that counts its commands from the start. */
  unbench(p: SimPlayer): void {
    p.away = false;
    p.queue.length = 0;
    p.lastSeq = 0;
    p.cmd = createCmd();
    if (this.match.phase !== 'freeze') return;
    p.alive = p.keepRound === this.match.round; // as a survivor of the last round, who keeps the gear
    this.spawn(p);
  }

  /** Start from scratch: scores, money, stats. */
  restartMatch(): void {
    Object.assign(this.match, { round: 0, scoreT: 0, scoreCT: 0, winner: '', reason: '', mvp: '', items: [] });
    this.lossStreak = { T: 0, CT: 0 };
    for (const p of this.players) {
      p.kills = p.deaths = p.assists = p.headshots = p.shots = p.hits = 0;
      this.resetGear(p);
    }
    if (this.match.mode === 'bomb') this.startRound();
    else {
      this.match.phase = 'live';
      this.match.endsAt = this.time + RULES.tdmTime;
      for (const p of this.players) this.spawn(p);
      this.out.push({ type: 'round', what: 'start', winner: '' });
    }
    this.matchVersion++;
  }

  private resetGear(p: SimPlayer): void {
    p.money = RULES.money.start;
    p.alive = false;
    p.armor = 0;
    p.helmet = p.kit = false;
    p.armory = createArmory();
  }

  spawn(p: SimPlayer, at?: { pos: Vec3; yaw: number }): void {
    p.bought = [];
    if (p.spec || p.away) return;
    const survivor = p.alive && this.match.mode === 'bomb';
    const sp = at ?? this.pickSpawn(p);
    if (!at) p.spots = [sp.pos, ...p.spots].slice(0, 2);
    copy(p.move.pos, sp.pos);
    p.move.pos.y += 0.25;
    p.move.vel.x = p.move.vel.y = p.move.vel.z = 0;
    p.move.ducked = p.move.inDuck = false;
    p.move.duckElapsed = 0;
    p.move.stamina = 0;
    p.yaw = sp.yaw;
    p.pitch = 0;
    p.health = 100;
    p.blindUntil = 0;
    p.action = '';
    p.hurtBy.clear();
    p.spawnId++;
    const a = survivor ? p.armory : (p.armory = createArmory());
    a.punchPitch = a.punchYaw = 0;
    a.zoom = a.resumeZoom = 0;
    a.reloadEnd = 0;
    a.primed = 0;
    if (!a.slots[1]) giveWeapon(a, p.team === 'T' ? 'glock' : 'usp', !a.slots[0]);
    if (this.match.mode === 'tdm') {
      giveWeapon(a, p.bot ? p.bot.pickGun(p.team) : p.team === 'T' ? 'ak47' : 'm4a1');
      giveWeapon(a, 'he', false);
      p.armor = 100;
      p.helmet = true;
      p.protectedUntil = this.time + RULES.tdmProtect;
    } else {
      if (!survivor) { p.armor = 0; p.helmet = p.kit = false; }
      for (const s of a.slots) if (s && WEAPONS[s.id].magSize) { s.clip = WEAPONS[s.id].magSize; s.reserve = WEAPONS[s.id].reserveMax; }
    }
    p.alive = true;
    for (let i = 0; i < HISTORY; i++) this.record(p, i);
    p.bot?.reset();
    this.out.push({ type: 'spawn', player: p.id });
  }

  private pickSpawn(p: SimPlayer): { pos: Vec3; yaw: number } {
    const own = this.map.spawns.filter((s) => s.team === p.team || s.team === 'any');
    // The height counts: at the start of a round, those who have no place yet are far below the map.
    const free = (q: Vec3) => this.players.every((o) => o === p || !o.alive || Math.abs(o.move.pos.y - q.y) > 1000 || Math.hypot(o.move.pos.x - q.x, o.move.pos.z - q.z) > 48);
    if (this.match.mode === 'bomb' && !(this.match.waiting && this.match.phase === 'live')) {
      // A round: never the point of the round before. The whole team moves on by the same number of points, so nobody is in the way.
      const was = own.findIndex((s) => s.pos === p.spots[0]), next = was >= 0 && own.length > 1 ? own[(was + 1 + (this.turn % (own.length - 1))) % own.length] : null;
      if (next && free(next.pos)) return next;
      const open = own.filter((s, i) => i !== was && free(s.pos));
      return open.length ? open[this.rng.int(0, open.length - 1)] : own.find((s) => free(s.pos)) ?? own[p.id % own.length];
    }
    // Deathmatch and warm-up: far from any living enemy and out of their sight, and somewhere else than the last times and the place of death.
    const stale = p.spots.length ? [...p.spots, vec3(p.move.pos.x, p.move.pos.y, p.move.pos.z)] : [];
    const spots = [...own.map((s) => s.pos), ...(this.map.hotspots ?? [])];
    let best = spots[0], bs = -Infinity;
    for (const s of spots) {
      if (!free(s)) continue;
      let d = 4000, seen = 0;
      for (const o of this.players) {
        if (!o.alive || o.team === p.team) continue;
        d = Math.min(d, Math.hypot(o.move.pos.x - s.x, o.move.pos.z - s.z));
        if (this.visible(this.eyePos(o, vec3()), vec3(s.x, s.y + 60, s.z))) seen++;
      }
      let score = Math.min(d, 1800) - seen * 900 + this.rng.next() * 900;
      for (const q of stale) { const far = Math.hypot(q.x - s.x, q.z - s.z); if (far < 700) score -= far < 48 ? 1e5 : 3000; }
      if (score > bs) { bs = score; best = s; }
    }
    return { pos: best, yaw: this.openYaw(best) };
  }

  /** The way with the longest view from a spot, so that nobody starts out facing a wall. */
  private openYaw(p: Vec3): number {
    const tr = createTrace(), o = vec3(), eye = vec3(p.x, p.y + 60, p.z);
    let yaw = 0, far = -1;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2, f = this.world.trace(eye, vec3(eye.x - Math.sin(a) * 1500, eye.y, eye.z - Math.cos(a) * 1500), o, o, tr).fraction;
      if (f > far) { far = f; yaw = k * 22.5; }
    }
    return yaw;
  }

  // ------------------------------------------------------------------ rounds

  startRound(): void {
    const m = this.match;
    m.round++;
    m.phase = 'freeze';
    m.endsAt = this.time + RULES.freeze;
    m.buyUntil = m.endsAt + RULES.buyTime;
    m.winner = m.reason = '';
    m.items = [];
    this.projectiles.length = 0;
    this.smokes = [];
    this.plan = this.rng.next() < 0.5 ? 'A' : 'B';
    // Move everyone out of the way first so spawn points are free.
    for (const p of this.players) p.move.pos.y = -9999;
    this.turn = this.rng.int(0, 999);
    // Those who had a point last round choose first; newcomers take what is left.
    for (const p of [...this.players].sort((a, b) => Math.min(1, b.spots.length) - Math.min(1, a.spots.length))) { p.armory.slots[4] = null; if (p.armory.active === 4) selectSlot(p.armory, fallbackSlot(p.armory), true); this.spawn(p); }
    const ts = this.players.filter((p) => p.team === 'T' && !p.spec && !p.away);
    const humans = ts.filter((p) => !p.isBot);
    const pool = humans.length ? humans : ts;
    m.bomb = { state: 'none', carrier: -1, x: 0, y: 0, z: 0, site: '', at: 0 };
    if (pool.length) this.giveBomb(pool[this.rng.int(0, pool.length - 1)]);
    for (const p of this.players) p.bot?.buy(this, p);
    this.out.push({ type: 'round', what: 'start', winner: '' });
    this.matchVersion++;
  }

  private giveBomb(p: SimPlayer): void {
    p.armory.slots[4] = { id: 'c4', clip: 0, reserve: 0 };
    Object.assign(this.match.bomb, { state: 'carried', carrier: p.id });
    this.matchVersion++;
  }

  private endRound(winner: TeamId, reason: RoundReason): void {
    const m = this.match;
    if (m.phase === 'end' || m.phase === 'over') return;
    const M = RULES.money, loser = otherTeam(winner);
    m.phase = 'end';
    m.endsAt = this.time + RULES.roundEnd;
    m.winner = winner;
    m.reason = reason;
    if (winner === 'T') m.scoreT++; else m.scoreCT++;
    this.lossStreak[winner] = 0;
    const lossPay = Math.min(M.lossMax, M.loss + M.lossStep * this.lossStreak[loser]++);
    for (const p of this.players) this.pay(p, p.team === winner ? M.win : lossPay);
    m.mvp = this.players.filter((p) => p.team === winner && !p.spec).sort((a, b) => b.kills - a.kills)[0]?.name ?? '';
    this.out.push({ type: 'round', what: 'end', winner });
    this.matchVersion++;
  }

  private pay(p: SimPlayer, n: number): void {
    if (this.match.mode === 'bomb') p.money = Math.min(RULES.money.max, p.money + n);
  }

  /** Start or stop waiting for opponents. Returns true while waiting. */
  private stepWaiting(): boolean {
    const m = this.match, has = (t: TeamId) => this.players.some((p) => p.team === t && !p.spec);
    const alone = this.gate || !has('T') || !has('CT');
    if (alone && !m.waiting && (m.phase === 'live' || m.phase === 'freeze')) {
      m.waiting = true;
      m.phase = 'live';
      this.matchVersion++;
    } else if (!alone && m.waiting) {
      m.waiting = false;
      this.matchVersion++;
      // Nothing played yet: a clean start. Otherwise the score stands.
      if (!m.scoreT && !m.scoreCT) this.restartMatch();
      else if (m.mode === 'bomb') this.startRound();
    }
    if (m.waiting && m.mode === 'tdm') m.endsAt += TICK_DT;
    return m.waiting;
  }

  private stepMatch(): void {
    if (this.stepWaiting()) return;
    const m = this.match;
    if (m.mode === 'tdm') {
      if (m.phase === 'live') {
        if (this.time >= m.endsAt + (m.scoreT === m.scoreCT ? RULES.tdmExtra : 0) || Math.max(m.scoreT, m.scoreCT) >= RULES.tdmScore) {
          m.phase = 'over';
          m.winner = m.scoreT === m.scoreCT ? '' : m.scoreT > m.scoreCT ? 'T' : 'CT';
          m.reason = 'score';
          m.endsAt = this.time + RULES.matchEnd;
          this.out.push({ type: 'round', what: 'over', winner: m.winner });
          this.matchVersion++;
        }
      } else if (this.time >= m.endsAt) this.restartMatch();
      return;
    }
    if (m.phase === 'freeze' && this.time >= m.endsAt) {
      m.phase = 'live';
      m.endsAt = this.time + RULES.round;
      this.out.push({ type: 'round', what: 'live', winner: '' });
      this.matchVersion++;
    } else if (m.phase === 'live' || m.phase === 'planted') {
      const alive = (t: TeamId) => this.players.some((p) => p.team === t && p.alive);
      if (m.phase === 'planted' && this.time >= m.bomb.at) this.detonateBomb();
      else if (!alive('CT')) this.endRound('T', 'elim');
      else if (!alive('T') && m.phase === 'live') this.endRound('CT', 'elim');
      else if (m.phase === 'live' && this.time >= m.endsAt) this.endRound('CT', 'time');
    } else if (m.phase === 'end') {
      if (m.bomb.state === 'planted' && this.time >= m.bomb.at) this.detonateBomb();
      if (this.time < m.endsAt) return;
      const even = RULES.halfRounds * 2, extra = m.scoreT + m.scoreCT - even;
      if (Math.max(m.scoreT, m.scoreCT) >= RULES.winScore && (!this.overtime || extra < 1 || extra > RULES.overtimeRounds || Math.abs(m.scoreT - m.scoreCT) > 1)) {
        m.phase = 'over';
        m.winner = m.scoreT > m.scoreCT ? 'T' : 'CT';
        m.endsAt = this.time + RULES.matchEnd;
        this.out.push({ type: 'round', what: 'over', winner: m.winner });
        this.matchVersion++;
      } else {
        if (m.round === RULES.halfRounds) this.swapSides('half');
        else if (this.overtime && extra >= 0) {
          this.swapSides('overtime');
          // Both sides can buy everything: a round without guns must not decide a match.
          for (const p of this.players) p.money = RULES.overtimeMoney;
        }
        this.startRound();
      }
    } else if (m.phase === 'over' && this.time >= m.endsAt) {
      this.restartMatch();
    }
  }

  private swapSides(what: 'half' | 'overtime'): void {
    const m = this.match;
    [m.scoreT, m.scoreCT] = [m.scoreCT, m.scoreT];
    this.lossStreak = { T: 0, CT: 0 };
    for (const p of this.players) { p.team = otherTeam(p.team); this.resetGear(p); }
    this.out.push({ type: 'round', what, winner: '' });
  }

  private detonateBomb(): void {
    const m = this.match, b = m.bomb;
    const pos = vec3(b.x, b.y + 8, b.z);
    b.state = 'exploded';
    this.out.push({ type: 'explode', kind: 'c4', pos, owner: b.carrier }, { type: 'bomb', what: 'exploded', player: b.carrier });
    this.endRound('T', 'bomb');
    const owner = this.byId(b.carrier) ?? null;
    for (const p of this.players) {
      if (!p.alive) continue;
      const dx = p.move.pos.x - b.x, dz = p.move.pos.z - b.z, d = Math.hypot(dx, dz);
      const dmg = RULES.bombDamage * Math.max(0, 1 - d / RULES.bombRadius) ** 1.5;
      if (dmg >= 1) this.hurt(owner, p, 'c4', Math.floor(dmg), 'chest', vec3(p.move.pos.x, p.move.pos.y + 40, p.move.pos.z), vec3(dx / (d || 1), 0.4, dz / (d || 1)));
    }
    this.matchVersion++;
  }

  // ------------------------------------------------------------------ economy

  canBuy(p: SimPlayer): boolean {
    if (!p.alive) return false;
    if (this.match.waiting) return true;
    return this.match.mode === 'tdm' ? this.match.phase === 'live' : this.match.phase === 'freeze' || (this.match.phase === 'live' && this.time < this.match.buyUntil);
  }

  buy(p: SimPlayer, id: BuyId): boolean {
    const it = BUY_ITEMS.find((i) => i.id === id);
    const free = this.match.mode === 'tdm', a = p.armory;
    // A helmet alone, on top of a full vest, costs the difference.
    const price = id === 'vesthelm' && p.armor >= 100 ? HELMET_PRICE : it?.price ?? 0;
    if (!it || !this.canBuy(p) || (it.team && it.team !== p.team && !free) || (!free && p.money < price)) return false;
    let undo: () => boolean;
    if (id === 'primammo' || id === 'secammo') {
      const h = p.armory.slots[id === 'primammo' ? 0 : 1], box = h && AMMO[h.id];
      if (!h || !box || h.reserve >= WEAPONS[h.id].reserveMax || (!free && p.money < box.price)) return false;
      h.reserve = Math.min(WEAPONS[h.id].reserveMax, h.reserve + box.rounds);
      if (!free) p.money -= box.price;
      return true;
    }
    if (id === 'vest' || id === 'vesthelm') {
      if (p.armor >= 100 && (id === 'vest' || p.helmet)) return false;
      const armor = p.armor, helmet = p.helmet;
      p.armor = 100;
      if (id === 'vesthelm') p.helmet = true;
      undo = () => { if (p.armor < 100 || (id === 'vest' && p.helmet !== helmet)) return false; p.armor = armor; p.helmet = helmet; return true; };
    } else if (id === 'kit') {
      if (p.kit) return false;
      p.kit = true;
      undo = () => { const had = p.kit; p.kit = false; return had; };
    } else {
      const def = WEAPONS[id];
      if (def.model.kind === 'grenade') {
        const i = ['he', 'flash', 'smoke'].indexOf(id);
        if (p.armory.nades[i] >= def.model.maxCarry) return false;
        giveWeapon(p.armory, id, false);
        undo = () => {
          if (a !== p.armory || !a.nades[i] || a.primed) return false;
          a.nades[i]--;
          if (!a.nades[i]) {
            const left = GRENADES.find((_, k) => a.nades[k] > 0);
            if (left) { if (a.slots[3]?.id === id) a.slots[3] = { id: left, clip: 0, reserve: 0 }; } else { a.slots[3] = null; if (a.active === 3) selectSlot(a, fallbackSlot(a), true); }
          }
          return true;
        };
      } else {
        if (p.armory.slots[def.slot]?.id === id) return false;
        if (!free) this.dropWeapon(p, def.slot as 0 | 1, 0);
        giveWeapon(p.armory, id);
        undo = () => {
          const s = def.slot as 0 | 1, h = a.slots[s];
          if (a !== p.armory || h?.id !== id || h.clip < def.magSize) return false;
          a.slots[s] = null;
          if (s === 1) giveWeapon(a, p.team === 'T' ? 'glock' : 'usp', false);
          if (a.active === s) selectSlot(a, fallbackSlot(a), true);
          return true;
        };
      }
    }
    if (!free) { p.money -= price; p.bought.push({ id, price, undo }); }
    return true;
  }

  /** Hand back something bought this round and not used yet, for the full price. */
  sell(p: SimPlayer, id: BuyId): boolean {
    if (!this.canBuy(p)) return false;
    for (let i = p.bought.length - 1; i >= 0; i--) {
      const b = p.bought[i];
      if (b.id !== id) continue;
      p.bought.splice(i, 1);
      if (!b.undo()) return false;
      p.money = Math.min(RULES.money.max, p.money + b.price);
      return true;
    }
    return false;
  }

  /** Throw a gun or the bomb on the ground. */
  dropWeapon(p: SimPlayer, slot: 0 | 1 | 4, speed = 90): void {
    const a = p.armory, h = a.slots[slot];
    if (!h) return;
    a.slots[slot] = null;
    if (a.active === slot) selectSlot(a, fallbackSlot(a), true);
    const y = (p.yaw * Math.PI) / 180;
    // Slide it out in front, stopping at walls, then let it fall.
    const from = vec3(p.move.pos.x, p.move.pos.y + 30, p.move.pos.z);
    const to = vec3(from.x - Math.sin(y) * speed, from.y, from.z - Math.cos(y) * speed);
    const box = vec3(4, 1, 4), nbox = vec3(-4, -1, -4);
    this.world.trace(from, to, nbox, box, this.tr);
    const e = vec3(this.tr.endPos.x, this.tr.endPos.y, this.tr.endPos.z);
    this.world.trace(e, vec3(e.x, e.y - 400, e.z), nbox, box, this.tr);
    const g = this.tr.endPos;
    if (h.id === 'c4') {
      Object.assign(this.match.bomb, { state: 'dropped', carrier: -1, x: g.x, y: g.y, z: g.z });
      this.out.push({ type: 'bomb', what: 'dropped', player: p.id });
    } else {
      const items = this.match.items;
      items.push({ id: this.nextId++, weapon: h.id, clip: h.clip, reserve: h.reserve, x: r1(g.x), y: r1(g.y), z: r1(g.z), yaw: r1(p.yaw + 90 + this.rng.range(-30, 30)) });
      if (items.length > 24) items.shift();
    }
    this.matchVersion++;
  }

  private dropLoot(p: SimPlayer): void {
    if (p.armory.slots[4]) this.dropWeapon(p, 4, 0);
    if (this.match.mode !== 'bomb') return;
    if (p.armory.slots[0]) this.dropWeapon(p, 0, 20);
    else if (p.armory.slots[1]) this.dropWeapon(p, 1, 20);
  }

  private stepPickups(p: SimPlayer, use: boolean): void {
    const b = this.match.bomb, at = p.move.pos;
    if (b.state === 'dropped' && p.team === 'T' && Math.hypot(b.x - at.x, b.z - at.z) < 40 && Math.abs(b.y - at.y) < 50 && this.time > p.actionStart + 1) {
      this.giveBomb(p);
      this.out.push({ type: 'bomb', what: 'picked', player: p.id });
    }
    const items = this.match.items;
    for (let i = 0; i < items.length; i++) {
      const it = items[i], slot = WEAPONS[it.weapon].slot as 0 | 1;
      if (Math.hypot(it.x - at.x, it.z - at.z) > (use ? 64 : 34) || Math.abs(it.y - at.y) > 50) continue;
      const have = p.armory.slots[slot];
      if (have && !use) continue;
      items.splice(i, 1);
      if (have) this.dropWeapon(p, slot);
      p.armory.slots[slot] = { id: it.weapon, clip: it.clip, reserve: it.reserve };
      if (slot < p.armory.active || have) selectSlot(p.armory, slot, true);
      this.out.push({ type: 'pickup', player: p.id, weapon: it.weapon });
      this.matchVersion++;
      return;
    }
  }

  // ------------------------------------------------------------------ tick

  /** Queue a client command; duplicates and stale ones are ignored. */
  enqueue(p: SimPlayer, cmd: UserCmd): void {
    if (cmd.seq <= p.lastSeq || p.queue.length > 24) return;
    p.lastSeq = cmd.seq;
    p.queue.push(copyCmd(createCmd(), cmd));
  }

  /** Advance one tick. Events since the previous call are appended to `out`. */
  /** Bots may plan one path a tick between them. All of them at once, as at the start of a round, is a visible hitch. */
  pathsLeft = 0;

  step(out: GameEvent[]): void {
    this.time += TICK_DT;
    this.tick++;
    this.pathsLeft = 1;
    this.stepMatch();

    for (const p of [...this.players]) {
      if (!p.alive) {
        p.queue.length = 0;
        if (!p.spec && (this.match.mode === 'tdm' || this.match.waiting) && this.match.phase === 'live' && this.time >= p.respawnAt) this.spawn(p);
        continue;
      }
      if (p.bot) {
        p.cmd.slot = -1;
        p.bot.think(this, p, p.cmd);
        p.cmd.rt = this.tick;
        this.runCmd(p, p.cmd);
        continue;
      }
      p.budget = Math.min(MAX_BUDGET, p.budget + 1);
      let ran = 0;
      while (p.queue.length && p.budget > 0 && p.alive) {
        copyCmd(p.cmd, p.queue.shift()!);
        p.budget--;
        ran++;
        this.runCmd(p, p.cmd);
      }
      // One command runs for each one that arrives, so whatever is left over now would delay everything this player does
      // from here on. The time those commands stood for has passed: drop them, and the client corrects itself once.
      p.behind = p.queue.length ? p.behind + 1 : 0;
      if (p.queue.length > MAX_WAITING || p.behind > MAX_BEHIND) { p.queue.length = 0; p.behind = 0; }
      // A silent client still falls, and cannot hover by withholding commands.
      p.idleTicks = ran ? 0 : p.idleTicks + 1;
      if (p.idleTicks > 20 && p.alive) {
        p.cmd.forward = p.cmd.side = p.cmd.buttons = 0;
        p.cmd.slot = -1;
        p.budget = 0;
        this.runCmd(p, p.cmd);
      }
    }
    this.stepProjectiles();
    for (const p of this.players) this.record(p, this.tick % HISTORY);
    for (const e of this.out) out.push(e);
    this.out.length = 0;
  }

  private runCmd(p: SimPlayer, cmd: UserCmd): void {
    p.yaw = cmd.yaw;
    p.pitch = Math.max(-89, Math.min(89, cmd.pitch));
    cmd.pitch = p.pitch;
    const c = this.context(p);
    this.stepObjective(p, cmd);
    c.busy = p.action !== '';
    if (p.protectedUntil > this.time && cmd.buttons & (Btn.ATTACK | Btn.ATTACK2)) p.protectedUntil = 0;
    this.wevents.length = 0;
    stepPlayer(this.mover, this.weapons, p, cmd, c, this.wevents);
    if (p.move.landSpeed > 580) {
      const dmg = Math.floor(((p.move.landSpeed - 580) * 100) / 444);
      if (dmg > 0) this.hurt(null, p, 'fall', dmg, 'leg', vec3(p.move.pos.x, p.move.pos.y, p.move.pos.z), vec3(0, -1, 0));
    }
    if (!c.frozen) this.stepPickups(p, (cmd.buttons & Btn.USE) !== 0 && p.action === '');
    for (const ev of this.wevents) {
      if (ev.type === 'fire') {
        p.shots++;
        for (const d of ev.dirs) this.resolveBullet(p, ev.weapon, d, cmd.rt);
      } else if (ev.type === 'melee') {
        this.out.push({ type: 'melee', player: p.id, stab: ev.stab });
        this.resolveMelee(p, ev, cmd.rt);
      } else if (ev.type === 'reload') this.out.push({ type: 'reload', player: p.id, weapon: ev.weapon, duration: ev.duration });
      else if (ev.type === 'throw') this.throwGrenade(p, ev.weapon, ev.dir, ev.lob);
    }
  }

  private context(p: SimPlayer): StepContext & { busy: boolean } {
    const c = this.ctx;
    c.frozen = this.match.phase === 'freeze';
    c.others.length = 0;
    for (const q of this.players) if (q !== p && q.alive) c.others.push(q.move.pos);
    return c;
  }

  siteAt(p: Vec3): 'A' | 'B' | '' {
    const s = this.map.bombsites;
    if (!s) return '';
    for (const k of ['A', 'B'] as const) if (p.x > s[k].min.x && p.x < s[k].max.x && p.z > s[k].min.z && p.z < s[k].max.z) return k;
    return '';
  }

  private stepObjective(p: SimPlayer, cmd: UserCmd): void {
    const m = this.match, b = m.bomb, a = p.armory, at = p.move.pos;
    const use = (cmd.buttons & Btn.USE) !== 0;
    let act: SimPlayer['action'] = '';
    if (m.phase === 'live' && !m.waiting && b.state === 'carried' && b.carrier === p.id && a.slots[4]) {
      if ((use || (a.active === 4 && cmd.buttons & Btn.ATTACK)) && p.move.onGround && this.siteAt(at)) act = 'plant';
    } else if (m.phase === 'planted' && b.state === 'planted' && p.team === 'CT' && use) {
      if (p.move.onGround && Math.hypot(b.x - at.x, b.z - at.z) < RULES.defuseRange && Math.abs(b.y - at.y) < 50) act = 'defuse';
    }
    if (act !== p.action) {
      p.action = act;
      p.actionStart = this.time;
      if (act) this.out.push({ type: 'bomb', what: act === 'plant' ? 'planting' : 'defusing', player: p.id });
      if (act === 'plant') selectSlot(a, 4);
    }
    if (!act) return;
    const el = this.time - p.actionStart;
    if (act === 'plant' && el >= RULES.plantTime) {
      const y = (p.yaw * Math.PI) / 180;
      a.slots[4] = null;
      selectSlot(a, fallbackSlot(a), true);
      Object.assign(b, { state: 'planted', x: at.x - Math.sin(y) * 14, y: at.y, z: at.z - Math.cos(y) * 14, site: this.siteAt(at), at: this.time + RULES.bombTimer });
      m.phase = 'planted';
      m.endsAt = b.at;
      p.action = '';
      for (const q of this.players) if (q.team === 'T') this.pay(q, RULES.money.plant);
      this.out.push({ type: 'bomb', what: 'planted', player: p.id });
      this.matchVersion++;
    } else if (act === 'defuse' && el >= (p.kit ? RULES.defuseTimeKit : RULES.defuseTime)) {
      b.state = 'defused';
      p.action = '';
      this.pay(p, RULES.money.objective);
      this.out.push({ type: 'bomb', what: 'defused', player: p.id });
      this.endRound('CT', 'defuse');
    }
  }

  // ------------------------------------------------------------------ combat

  eyePos(p: SimPlayer, out: Vec3): Vec3 {
    out.x = p.move.pos.x;
    out.y = p.move.pos.y + p.move.eyeHeight;
    out.z = p.move.pos.z;
    return out;
  }

  /** Line of sight between two points against world brushes. */
  visible(a: Vec3, b: Vec3): boolean {
    return this.world.trace(a, b, this.zero, this.zero, this.tr).fraction === 1;
  }

  /** What a bot can see: walls and smoke block it. */
  canSee(a: Vec3, b: Vec3): boolean {
    const dist = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    for (const s of this.smokes) if (this.time > s.from + 0.8 && segmentDist(a, b, s.pos) < SMOKE_RADIUS * 0.75) return false;
    return this.visible(a, b);
  }

  private record(p: SimPlayer, slot: number): void {
    const h = p.hist, i = slot * 6;
    h[i] = p.move.pos.x; h[i + 1] = p.move.pos.y; h[i + 2] = p.move.pos.z;
    h[i + 3] = p.yaw; h[i + 4] = p.move.ducked ? 1 : 0; h[i + 5] = p.alive ? p.spawnId : 0;
  }

  /** Pose of `q` as the shooter saw it at (fractional) tick `rt`. */
  private rewind(q: SimPlayer, rt: number): typeof this.rw {
    const r = this.rw, now = this.tick - 1;
    const t = Math.min(now, Math.max(this.tick - MAX_REWIND, Number.isFinite(rt) ? rt : now));
    const t0 = Math.floor(t), f = t - t0, i = ((t0 + HISTORY) % HISTORY) * 6, j = ((Math.min(now, t0 + 1) + HISTORY) % HISTORY) * 6, h = q.hist;
    const same = h[i + 5] === q.spawnId && h[j + 5] === q.spawnId;
    if (!same || t0 < 0) { copy(r.pos, q.move.pos); r.yaw = q.yaw; r.ducked = q.move.ducked; }
    else {
      r.pos.x = h[i] + (h[j] - h[i]) * f; r.pos.y = h[i + 1] + (h[j + 1] - h[i + 1]) * f; r.pos.z = h[i + 2] + (h[j + 2] - h[i + 2]) * f;
      r.yaw = h[j + 3];
      r.ducked = h[f < 0.5 ? i + 4 : j + 4] === 1;
    }
    r.alive = q.alive;
    return r;
  }

  private resolveBullet(shooter: SimPlayer, weapon: WeaponId, dir: Vec3, rt: number): void {
    const def = WEAPONS[weapon];
    let o = this.eyePos(shooter, vec3());
    const first = o;
    let left = def.range, dist = 0, mult = 1;
    let end = o;
    for (let pass = 0; pass < 3; pass++) {
      this.world.trace(o, vec3(o.x + dir.x * left, o.y + dir.y * left, o.z + dir.z * left), this.zero, this.zero, this.tr);
      if (this.tr.startSolid) break;
      const hitWorld = this.tr.fraction < 1, brush = hitWorld ? this.world.brushes[this.tr.brush] : null, normal = vec3(this.tr.normal.x, this.tr.normal.y, this.tr.normal.z);
      let t = this.tr.fraction * left;
      let victim: SimPlayer | null = null, group: HitGroup = 'chest';
      for (const q of this.players) {
        if (q === shooter || !q.alive || q.team === shooter.team) continue;
        const r = this.rewind(q, rt);
        const h = rayVsBody(o, dir, t, r.pos, r.yaw, r.ducked, this.hit);
        if (h) { t = h.t; victim = q; group = h.group; }
      }
      const at = vec3(o.x + dir.x * t, o.y + dir.y * t, o.z + dir.z * t);
      end = at;
      if (victim) {
        shooter.hits++;
        this.damage(shooter, victim, weapon, def.damage * mult, dist + t, group, at, dir, pass > 0);
        break;
      }
      if (!brush) break;
      this.out.push({ type: 'impact', shooter: shooter.id, pos: at, normal, material: brush.material });
      const thick = brushExit(brush, at, dir);
      const keep = Number.isFinite(thick) ? penetrate(brush.material, thick, def.penetration) : 0;
      if (keep <= 0) break;
      mult *= keep;
      const adv = thick + 0.1;
      o = vec3(at.x + dir.x * adv, at.y + dir.y * adv, at.z + dir.z * adv);
      dist += t + adv;
      left -= t + adv;
      this.out.push({ type: 'impact', shooter: shooter.id, pos: vec3(o.x, o.y, o.z), normal: vec3(dir.x, dir.y, dir.z), material: brush.material });
    }
    this.out.push({ type: 'shot', shooter: shooter.id, weapon, origin: first, end });
  }

  private resolveMelee(p: SimPlayer, ev: Extract<WeaponEvent, { type: 'melee' }>, rt: number): void {
    const o = this.eyePos(p, vec3()), d = ev.dir, range = ev.range + 14;
    this.world.trace(o, vec3(o.x + d.x * range, o.y + d.y * range, o.z + d.z * range), this.zero, this.zero, this.tr);
    let t = this.tr.fraction * range;
    const wall = this.tr.fraction < 1, normal = vec3(this.tr.normal.x, this.tr.normal.y, this.tr.normal.z);
    let victim: SimPlayer | null = null, group: HitGroup = 'chest';
    for (const q of this.players) {
      if (q === p || !q.alive || q.team === p.team) continue;
      const r = this.rewind(q, rt);
      const h = rayVsBody(o, d, t + 8, r.pos, r.yaw, r.ducked, this.hit);
      if (h) { t = h.t; victim = q; group = h.group; }
    }
    const pos = vec3(o.x + d.x * t, o.y + d.y * t, o.z + d.z * t);
    if (victim) {
      // Backstab: attacker behind the victim, both facing roughly the same way.
      const dy = Math.abs(((victim.yaw - p.yaw + 540) % 360) - 180);
      this.damage(p, victim, 'knife', ev.damage * (ev.stab && dy < 60 ? ev.backstabMult : 1), 0, group === 'head' ? 'chest' : group, pos, d, false);
    } else if (wall) this.out.push({ type: 'impact', shooter: p.id, pos, normal, material: 'knife' });
  }

  private damage(att: SimPlayer, vic: SimPlayer, weapon: WeaponId, base: number, dist: number, group: HitGroup, pos: Vec3, dir: Vec3, wall: boolean): void {
    if (vic.protectedUntil > this.time) return;
    const before = vic.armor;
    let dealt = applyDamage(vic, WEAPONS[weapon], base, dist, group);
    vic.health += dealt; // hurt() subtracts it
    if (att.isBot && weapon !== 'knife') dealt = Math.min(dealt, botMaxHit(this.options.difficulty));
    // Tagging and flinch: hits slow you down and jerk your aim, less so with armour.
    const covered = before > 0 && group !== 'leg' && (group !== 'head' || vic.helmet);
    // Never below half of running speed: a burst used to stack up and pin people to the spot.
    const v = Math.hypot(vic.move.vel.x, vic.move.vel.z), slow = v > TAG_SPEED ? Math.max(0.7, TAG_SPEED / v) : 1;
    vic.move.vel.x *= slow; vic.move.vel.z *= slow;
    vic.armory.punchPitch = Math.min(6, vic.armory.punchPitch + (covered ? 0.6 : group === 'head' ? 5 : 2));
    this.hurt(att, vic, weapon, dealt, group, pos, dir, wall);
  }

  private hurt(att: SimPlayer | null, vic: SimPlayer, weapon: WeaponId | 'fall', amount: number, group: HitGroup, pos: Vec3, dir: Vec3, wall = false): void {
    if (!vic.alive || vic.protectedUntil > this.time) return;
    vic.health -= amount;
    this.out.push({ type: 'damage', attacker: att?.id ?? -1, victim: vic.id, amount, group, pos, dir, weapon });
    if (att) {
      vic.hurtBy.set(att.id, (vic.hurtBy.get(att.id) ?? 0) + amount);
      if (att !== vic) vic.bot?.onDamaged(att.id, this.time);
    }
    if (vic.health > 0) return;
    vic.alive = false;
    vic.health = 0;
    vic.deaths++;
    vic.diedAt = this.time;
    vic.respawnAt = this.time + RULES.tdmRespawn;
    vic.action = '';
    const enemyKill = att && att.team !== vic.team;
    if (att && enemyKill) {
      att.kills++;
      if (group === 'head') att.headshots++;
      this.pay(att, weapon === 'knife' ? RULES.money.knifeKill : RULES.money.kill);
      if (this.match.mode === 'tdm') { if (att.team === 'T') this.match.scoreT++; else this.match.scoreCT++; this.matchVersion++; }
    }
    let assist = -1;
    for (const [id, d] of vic.hurtBy) {
      const h = this.byId(id);
      if (h && h !== att && h.team !== vic.team && d >= 40) { h.assists++; assist = id; break; }
    }
    this.dropLoot(vic);
    this.out.push({ type: 'kill', killer: att?.id ?? vic.id, victim: vic.id, assist, weapon, headshot: group === 'head', wall, blind: !!att && att.blindUntil > this.time + 0.5, dir });
  }

  // ------------------------------------------------------------------ grenades

  private throwGrenade(p: SimPlayer, kind: GrenadeId, dir: Vec3, lob: boolean): void {
    const eye = this.eyePos(p, vec3());
    const speed = lob ? 330 : 780;
    // Start slightly ahead, but never inside a wall.
    this.world.trace(eye, vec3(eye.x + dir.x * 16, eye.y + dir.y * 16, eye.z + dir.z * 16), NADE_MIN, NADE_MAX, this.tr);
    const m = WEAPONS[kind].model;
    this.projectiles.push({
      id: this.nextId++ & 0xffff, kind, owner: p.id, resting: false, pos: vec3(this.tr.endPos.x, this.tr.endPos.y, this.tr.endPos.z),
      vel: vec3(dir.x * speed + p.move.vel.x, dir.y * speed + 110 + p.move.vel.y * 0.5, dir.z * speed + p.move.vel.z),
      at: this.time + (m.kind === 'grenade' ? m.fuse : 1.5),
    });
    this.out.push({ type: 'throw', player: p.id, weapon: kind });
  }

  private stepProjectiles(): void {
    this.smokes = this.smokes.filter((s) => s.until > this.time);
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const g = this.projectiles[i];
      if (!g.resting) {
        g.vel.y -= 640 * TICK_DT;
        let left = 1;
        for (let k = 0; k < 3 && left > 0.01; k++) {
          const to = vec3(g.pos.x + g.vel.x * TICK_DT * left, g.pos.y + g.vel.y * TICK_DT * left, g.pos.z + g.vel.z * TICK_DT * left);
          this.world.trace(g.pos, to, NADE_MIN, NADE_MAX, this.tr);
          copy(g.pos, this.tr.endPos);
          if (this.tr.fraction === 1) break;
          left *= 1 - this.tr.fraction;
          const n = this.tr.normal, vn = g.vel.x * n.x + g.vel.y * n.y + g.vel.z * n.z;
          if (vn < -70) this.out.push({ type: 'bounce', pos: vec3(g.pos.x, g.pos.y, g.pos.z) });
          const e = 0.45, fr = n.y > 0.7 ? 0.78 : 0.88;
          g.vel.x = (g.vel.x - n.x * vn) * fr - n.x * vn * e;
          g.vel.y = (g.vel.y - n.y * vn) * fr - n.y * vn * e;
          g.vel.z = (g.vel.z - n.z * vn) * fr - n.z * vn * e;
          if (n.y > 0.7 && Math.hypot(g.vel.x, g.vel.y, g.vel.z) < 45) { g.resting = true; g.vel.x = g.vel.y = g.vel.z = 0; break; }
        }
      }
      // Smoke waits until it has settled; the others go off on the fuse.
      if (this.time < g.at || (g.kind === 'smoke' && !g.resting && this.time < g.at + 3)) continue;
      this.projectiles.splice(i, 1);
      this.detonate(g);
    }
  }

  private detonate(g: Projectile): void {
    const pos = vec3(g.pos.x, g.pos.y + 4, g.pos.z), owner = this.byId(g.owner) ?? null;
    this.out.push({ type: 'explode', kind: g.kind, pos, owner: g.owner });
    if (g.kind === 'smoke') {
      this.smokes.push({ pos: vec3(pos.x, pos.y + 40, pos.z), from: this.time, until: this.time + SMOKE_TIME });
      return;
    }
    for (const p of this.players) {
      if (!p.alive) continue;
      const eye = this.eyePos(p, vec3()), chest = vec3(p.move.pos.x, p.move.pos.y + 36, p.move.pos.z);
      const dx = chest.x - pos.x, dy = chest.y - pos.y, dz = chest.z - pos.z, d = Math.hypot(dx, dy, dz) || 1;
      if (!this.visible(pos, eye) && !this.visible(pos, chest)) continue;
      if (g.kind === 'he') {
        if (d > 350 || (owner && owner !== p && owner.team === p.team)) continue;
        let dmg = 98 * (1 - d / 350) ** 0.9;
        if (p.armor > 0) { p.armor = Math.max(0, Math.floor(p.armor - dmg * 0.25)); dmg *= 0.58; }
        const push = 260 * (1 - d / 350);
        p.move.vel.x += (dx / d) * push; p.move.vel.y += 60 * (1 - d / 350); p.move.vel.z += (dz / d) * push;
        this.hurt(owner, p, 'he', Math.max(1, Math.floor(dmg)), 'chest', chest, vec3(dx / d, dy / d + 0.3, dz / d));
      } else {
        const smoke = this.smokes.some((s) => segmentDist(eye, pos, s.pos) < SMOKE_RADIUS * 0.7);
        if (d > 1600 || smoke) continue;
        const yr = (p.yaw * Math.PI) / 180, pr = (p.pitch * Math.PI) / 180;
        const dot = (-Math.sin(yr) * Math.cos(pr) * (pos.x - eye.x) + Math.sin(pr) * (pos.y - eye.y) - Math.cos(yr) * Math.cos(pr) * (pos.z - eye.z)) / (Math.hypot(pos.x - eye.x, pos.y - eye.y, pos.z - eye.z) || 1);
        const facing = dot > 0.5 ? 1 : dot > 0 ? 0.6 : 0.22;
        const dur = 4.6 * facing * (1 - d / 1700);
        if (dur < 0.3) continue;
        p.blindUntil = Math.max(p.blindUntil, this.time + dur);
        this.out.push({ type: 'blind', player: p.id, dur });
      }
    }
  }
}

const NADE_MIN = vec3(-2, -2, -2), NADE_MAX = vec3(2, 2, 2);
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Distance from point c to segment ab. */
export function segmentDist(a: Vec3, b: Vec3, c: Vec3): number {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const l = dx * dx + dy * dy + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy + (c.z - a.z) * dz) / l));
  return Math.hypot(a.x + dx * t - c.x, a.y + dy * t - c.y, a.z + dz * t - c.z);
}
