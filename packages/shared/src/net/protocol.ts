import type { MapId } from '../map/index.ts';
import type { UserCmd } from '../movement/usercmd.ts';
import type { PlayerMoveState } from '../movement/pmove.ts';
import { WEAPON_IDS, type BuyId, type GrenadeId, type WeaponId } from '../weapons/defs.ts';
import type { ArmoryState, HeldWeapon } from '../weapons/weapon-sim.ts';
import type { BotDifficulty } from '../game/bot.ts';
import type { GameMode, MatchInfo, TeamId } from '../game/rules.ts';
import type { GameEvent, Smoke } from '../game/sim.ts';

/**
 * Wire format. Commands and snapshots are binary because they flow constantly;
 * everything else is JSON text. Bump PROTOCOL on any incompatible change.
 */
export const PROTOCOL = 10;
export const SNAPSHOT_EVERY = 2; // ticks: 30 Hz

export interface RoomOptions { map: MapId; mode: GameMode; difficulty: BotDifficulty; bots: number; open: boolean;
  /** Hosted match: up to 5v5, starts when its creator says so, sides locked, seats kept for players who lose the connection. */
  cup?: boolean;
  /** Hosted match: people other than its creator may watch. */
  watch?: boolean;
}

export type ClientMsg =
  | { t: 'join'; v: number; name: string; team: TeamId | 'auto' | 'spec'; room?: string; create?: RoomOptions; mode?: GameMode; /** For Play now. */ map?: string; /** Lobby key: see lobby.ts. */ lobby?: string; /** Secret of this browser, to get a tournament seat back. */ key?: string }
  | { t: 'buy'; id: BuyId }
  | { t: 'sell'; id: BuyId }
  | { t: 'drop' }
  | { t: 'team'; team: TeamId | 'auto' | 'spec' }
  | { t: 'chat'; text: string; team: boolean }
  | { t: 'radio'; n: number }
  | { t: 'ready'; on: boolean }
  /** Host only: begin the match with whoever is there. */
  | { t: 'start' }
  | { t: 'ping'; c: number };

export interface RosterRow {
  id: number; name: string; team: TeamId; /** Only watching. */ spec: boolean; bot: boolean; alive: boolean;
  /** Hosted match: ready to start; connection lost, seat kept. */
  ready: boolean; away: boolean;
  /** May start the match. */
  host: boolean;
  kills: number; deaths: number; assists: number; hs: number; acc: number; ping: number;
  /** Teammates only; -1 otherwise. */
  money: number;
}

export type ServerMsg =
  /** Sent on joining, and again when the match moves to another map or game type: everything starts over then. */
  | { t: 'welcome'; id: number; room: string; options: RoomOptions; smokes: Smoke[] }
  | { t: 'match'; m: MatchInfo }
  | { t: 'roster'; r: RosterRow[] }
  | { t: 'ev'; tick: number; e: GameEvent[] }
  | { t: 'chat'; from: string; id: number; team: TeamId | ''; text: string }
  | { t: 'radio'; from: string; id: number; n: number }
  /** A question for everyone, answered with /yes or /no. Empty once it is decided. */
  | { t: 'vote'; text: string }
  | { t: 'pong'; c: number; rtt: number }
  | { t: 'error'; msg: string };

export const MSG_CMD = 1;
export const MSG_SNAPSHOT = 2;

/** Growable little-endian writer. */
export class Writer {
  private buf = new ArrayBuffer(2048);
  private v = new DataView(this.buf);
  private n = 0;
  reset(): this { this.n = 0; return this; }
  private at(k: number): number {
    const o = this.n;
    if (o + k > this.buf.byteLength) {
      const b = new ArrayBuffer(this.buf.byteLength * 2);
      new Uint8Array(b).set(new Uint8Array(this.buf));
      this.buf = b;
      this.v = new DataView(b);
    }
    this.n = o + k;
    return o;
  }
  u8(x: number): void { const o = this.at(1); this.v.setUint8(o, x); }
  i8(x: number): void { const o = this.at(1); this.v.setInt8(o, x); }
  u16(x: number): void { const o = this.at(2); this.v.setUint16(o, x, true); }
  i16(x: number): void { const o = this.at(2); this.v.setInt16(o, x < -32768 ? -32768 : x > 32767 ? 32767 : x, true); }
  u32(x: number): void { const o = this.at(4); this.v.setUint32(o, x, true); }
  f32(x: number): void { const o = this.at(4); this.v.setFloat32(o, x, true); }
  f64(x: number): void { const o = this.at(8); this.v.setFloat64(o, x, true); }
  done(): Uint8Array<ArrayBuffer> { return new Uint8Array(this.buf.slice(0, this.n)); }
}

export class Reader {
  private readonly v: DataView;
  private n = 0;
  constructor(b: ArrayBuffer | Uint8Array) {
    this.v = b instanceof Uint8Array ? new DataView(b.buffer, b.byteOffset, b.byteLength) : new DataView(b);
  }
  get left(): number { return this.v.byteLength - this.n; }
  u8(): number { return this.v.getUint8(this.n++); }
  i8(): number { return this.v.getInt8(this.n++); }
  u16(): number { const x = this.v.getUint16(this.n, true); this.n += 2; return x; }
  i16(): number { const x = this.v.getInt16(this.n, true); this.n += 2; return x; }
  u32(): number { const x = this.v.getUint32(this.n, true); this.n += 4; return x; }
  f32(): number { const x = this.v.getFloat32(this.n, true); this.n += 4; return x; }
  f64(): number { const x = this.v.getFloat64(this.n, true); this.n += 8; return x; }
}

// ---------------------------------------------------------------- commands

const CMD_BYTES = 20;
export const MAX_CMDS = 12;

/** Angles go over the wire as f32: the client must predict with the same rounding (see quantizeCmd). */
export function quantizeCmd(c: UserCmd): UserCmd {
  c.yaw = Math.fround(c.yaw);
  c.pitch = Math.fround(c.pitch);
  c.rt = Math.fround(c.rt);
  return c;
}

export function encodeCmds(w: Writer, cmds: readonly UserCmd[]): Uint8Array<ArrayBuffer> {
  w.reset();
  w.u8(MSG_CMD);
  w.u8(cmds.length);
  for (const c of cmds) {
    w.u32(c.seq); w.f32(c.yaw); w.f32(c.pitch); w.i8(c.forward); w.i8(c.side); w.u8(c.buttons); w.i8(c.slot); w.f32(c.rt);
  }
  return w.done();
}

/** Decode untrusted client commands. Returns null if malformed. */
export function decodeCmds(data: Uint8Array): UserCmd[] | null {
  if (data.byteLength < 2 || data[0] !== MSG_CMD) return null;
  const n = data[1];
  if (n > MAX_CMDS || data.byteLength !== 2 + n * CMD_BYTES) return null;
  const r = new Reader(data.subarray(2));
  const out: UserCmd[] = [];
  for (let i = 0; i < n; i++) {
    const c: UserCmd = { seq: r.u32(), dt: 0, yaw: r.f32(), pitch: r.f32(), forward: r.i8(), side: r.i8(), buttons: r.u8(), slot: r.i8(), rt: r.f32() };
    if (!Number.isFinite(c.yaw) || !Number.isFinite(c.pitch) || !Number.isFinite(c.rt) || Math.abs(c.yaw) > 1e4) return null;
    c.pitch = Math.max(-89, Math.min(89, c.pitch));
    c.forward = Math.sign(c.forward);
    c.side = Math.sign(c.side);
    if (c.slot < -1 || c.slot > 4) c.slot = -1;
    out.push(c);
  }
  return out;
}

// ---------------------------------------------------------------- snapshots

export const PF = { ALIVE: 1, DUCKED: 2, GROUND: 4, BUSY: 8, PROTECTED: 16, RELOAD: 32, KIT: 64, HELMET: 128 } as const;

export interface NetPlayer {
  id: number; flags: number; spawnId: number; weapon: WeaponId; health: number;
  x: number; y: number; z: number; yaw: number; pitch: number; vx: number; vz: number;
}
export interface NetProjectile { id: number; kind: GrenadeId; x: number; y: number; z: number }
export interface SelfState {
  id: number; flags: number; spawnId: number; health: number; armor: number; money: number; yaw: number;
  /** Match time the current plant/defuse began. */
  actionStart: number;
  blindUntil: number; respawnAt: number;
  move: PlayerMoveState; armory: ArmoryState;
}
export interface Snapshot { tick: number; time: number; ack: number; self: SelfState; players: NetPlayer[]; projectiles: NetProjectile[] }

const POS = 8, ANG = 65536 / 360;
const NADE: readonly GrenadeId[] = ['he', 'flash', 'smoke'];

/** Exact (f64) so client replay is bit-identical to the server. */
function writeCore(w: Writer, m: PlayerMoveState, a: ArmoryState): void {
  for (const v of [m.pos.x, m.pos.y, m.pos.z, m.vel.x, m.vel.y, m.vel.z, m.duckElapsed, m.stamina, m.eyeHeight, m.landSpeed]) w.f64(v);
  w.u8((m.onGround ? 1 : 0) | (m.ducked ? 2 : 0) | (m.inDuck ? 4 : 0));
  w.u8(m.oldButtons);
  for (const h of a.slots) {
    w.u8(h ? WEAPON_IDS.indexOf(h.id) + 1 : 0);
    if (h) { w.u8(h.clip); w.u16(h.reserve); }
  }
  for (const n of a.nades) w.u8(n);
  w.u8(a.primed); w.u8(a.lastSlot); w.u8(a.active); w.u8(a.shotsFired);
  w.u8((a.triggerHeld ? 1 : 0) | (a.kickDir > 0 ? 2 : 0)); w.u8(a.zoom); w.u8(a.resumeZoom); w.u8(a.oldButtons);
  for (const v of [a.time, a.nextAttack, a.deployEnd, a.reloadEnd, a.decreaseShotsAt, a.accuracy, a.lastFire, a.punchPitch, a.punchYaw]) w.f64(v);
}

function readCore(r: Reader): { move: PlayerMoveState; armory: ArmoryState } {
  const pos = { x: r.f64(), y: r.f64(), z: r.f64() }, vel = { x: r.f64(), y: r.f64(), z: r.f64() };
  const duckElapsed = r.f64(), stamina = r.f64(), eyeHeight = r.f64(), landSpeed = r.f64();
  const f = r.u8(), oldButtons = r.u8();
  const held = (): HeldWeapon | null => {
    const i = r.u8();
    return i ? { id: WEAPON_IDS[i - 1], clip: r.u8(), reserve: r.u16() } : null;
  };
  const slots: ArmoryState['slots'] = [held(), held(), held(), held(), held()];
  const nades: ArmoryState['nades'] = [r.u8(), r.u8(), r.u8()];
  const primed = r.u8() as 0 | 1 | 2, lastSlot = r.u8() as ArmoryState['lastSlot'], active = r.u8() as ArmoryState['active'], shotsFired = r.u8();
  const g = r.u8(), zoom = r.u8() as 0 | 1 | 2, resumeZoom = r.u8() as 0 | 1 | 2, oldA = r.u8();
  return {
    move: { pos, vel, onGround: (f & 1) > 0, ducked: (f & 2) > 0, inDuck: (f & 4) > 0, duckElapsed, stamina, oldButtons, eyeHeight, landSpeed },
    armory: {
      slots, nades, primed, lastSlot, active, shotsFired, triggerHeld: (g & 1) > 0, kickDir: g & 2 ? 1 : -1, zoom, resumeZoom, oldButtons: oldA,
      time: r.f64(), nextAttack: r.f64(), deployEnd: r.f64(), reloadEnd: r.f64(), decreaseShotsAt: r.f64(), accuracy: r.f64(), lastFire: r.f64(), punchPitch: r.f64(), punchYaw: r.f64(),
    },
  };
}

export function encodeSnapshot(w: Writer, s: Snapshot): Uint8Array<ArrayBuffer> {
  w.reset();
  w.u8(MSG_SNAPSHOT);
  w.u32(s.tick); w.f64(s.time); w.u32(s.ack);
  const m = s.self;
  w.u8(m.id); w.u8(m.flags); w.u8(m.spawnId & 255); w.u8(m.health); w.u8(m.armor); w.u16(m.money);
  w.f32(m.yaw); w.f64(m.actionStart); w.f64(m.blindUntil); w.f64(m.respawnAt);
  writeCore(w, m.move, m.armory);
  w.u8(s.players.length);
  for (const p of s.players) {
    w.u8(p.id); w.u8(p.flags); w.u8(p.spawnId & 255); w.u8(WEAPON_IDS.indexOf(p.weapon)); w.u8(p.health);
    w.i16(p.x * POS); w.i16(p.y * POS); w.i16(p.z * POS);
    w.u16(Math.round((((p.yaw % 360) + 360) % 360) * ANG) & 65535); w.i8(Math.round(p.pitch)); w.i16(p.vx); w.i16(p.vz);
  }
  w.u8(s.projectiles.length);
  for (const g of s.projectiles) { w.u16(g.id); w.u8(NADE.indexOf(g.kind)); w.i16(g.x * POS); w.i16(g.y * POS); w.i16(g.z * POS); }
  return w.done();
}

export function decodeSnapshot(data: ArrayBuffer | Uint8Array): Snapshot {
  const r = new Reader(data);
  r.u8();
  const tick = r.u32(), time = r.f64(), ack = r.u32();
  const self = {
    id: r.u8(), flags: r.u8(), spawnId: r.u8(), health: r.u8(), armor: r.u8(), money: r.u16(),
    yaw: r.f32(), actionStart: r.f64(), blindUntil: r.f64(), respawnAt: r.f64(), ...readCore(r),
  };
  const players: NetPlayer[] = [];
  for (let n = r.u8(); n > 0; n--) {
    players.push({
      id: r.u8(), flags: r.u8(), spawnId: r.u8(), weapon: WEAPON_IDS[r.u8()], health: r.u8(),
      x: r.i16() / POS, y: r.i16() / POS, z: r.i16() / POS, yaw: r.u16() / ANG, pitch: r.i8(), vx: r.i16(), vz: r.i16(),
    });
  }
  const projectiles: NetProjectile[] = [];
  for (let n = r.u8(); n > 0; n--) projectiles.push({ id: r.u16(), kind: NADE[r.u8()], x: r.i16() / POS, y: r.i16() / POS, z: r.i16() / POS });
  return { tick, time, ack, self, players, projectiles };
}
