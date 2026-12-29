import { type Vec3, vec3 } from '../math/vec3.ts';
import { TICK_DT, TICK_RATE } from '../config/movement.ts';
import { PlayerMover, createPlayerMoveState } from '../movement/pmove.ts';
import { copyCmd, createCmd, type UserCmd } from '../movement/usercmd.ts';
import type { CollisionWorld } from '../physics/world.ts';
import { WeaponSim, createArmory, type WeaponEvent } from '../weapons/weapon-sim.ts';
import { stepPlayer, type PlayerCore } from '../game/player-step.ts';
import type { MatchInfo } from '../game/rules.ts';
import type { GameEvent, Smoke } from '../game/sim.ts';
import type { WeaponId } from '../weapons/defs.ts';
import { PF, SNAPSHOT_EVERY, Writer, decodeSnapshot, encodeCmds, quantizeCmd, type ClientMsg, type NetPlayer, type RosterRow, type RoomOptions, type ServerMsg, type Snapshot } from './protocol.ts';

export interface Transport {
  send(data: string | Uint8Array<ArrayBuffer>): void;
  onData: ((data: string | ArrayBuffer | Uint8Array) => void) | null;
  onClose: ((reason: string) => void) | null;
  close(): void;
}

/** A remote player as it should be drawn right now. */
export interface RemoteView {
  id: number; flags: number; spawnId: number; weapon: WeaponId; health: number;
  x: number; y: number; z: number; yaw: number; pitch: number; vx: number; vz: number;
}

/**
 * Client half of the netcode, free of any rendering: predicts the local player
 * with the server's own step function, rewinds and replays when a snapshot
 * disagrees, and plays other players back slightly in the past.
 */
export class NetClient {
  id = -1;
  room = '';
  options: RoomOptions | null = null;
  match: MatchInfo | null = null;
  roster: RosterRow[] = [];
  /** Latest authoritative snapshot. */
  snap: Snapshot | null = null;
  smokes: Smoke[] = [];
  readonly core: PlayerCore = { id: -1, move: createPlayerMoveState(), armory: createArmory() };
  /** Position of the previous predicted tick, for frame interpolation. */
  readonly prevPos = vec3();
  prevEye = 64;
  /** Residual prediction error, decayed to zero so corrections do not pop. */
  readonly error = vec3();
  rtt = 0;
  /** Corrections larger than 0.1 units since start (diagnostics). */
  corrections = 0;
  bytesIn = 0;
  /** Playback delay in ticks behind the newest snapshot. */
  interp: number;
  /** Fit the delay to the connection: short on a steady one, longer where snapshots arrive unevenly. */
  adapt = false;
  /** Earliest arrival seen (ms, relative to the snapshot's tick), and by how much recent ones came later. */
  private early = Infinity;
  private late = 0;

  onSpawn: ((yaw: number) => void) | null = null;
  /** Events about the local player or global state: handle at once. */
  onEvent: ((e: GameEvent) => void) | null = null;
  onRadio: ((m: Extract<ServerMsg, { t: 'radio' }>) => void) | null = null;
  onChat: ((m: Extract<ServerMsg, { t: 'chat' }>) => void) | null = null;
  onWelcome: (() => void) | null = null;
  /** The match moved to another map or game type. A new client has to take over, starting with this message. */
  onMoved: ((first: string) => void) | null = null;
  onVote: ((text: string) => void) | null = null;
  onError: ((msg: string) => void) | null = null;
  onMatch: ((m: MatchInfo) => void) | null = null;

  private readonly transport: Transport;
  private mover: PlayerMover;
  /** Messages kept while the map loads. */
  private held: (string | ArrayBuffer | Uint8Array)[] | null = null;
  private readonly weapons = new WeaponSim();
  private readonly pending: UserCmd[] = [];
  private readonly buffer: Snapshot[] = [];
  private readonly delayed: { tick: number; e: GameEvent }[] = [];
  private readonly writer = new Writer();
  private readonly scratch: WeaponEvent[] = [];
  private readonly others: Vec3[] = [];
  private renderTick = -1;
  private seq = 0;
  private spawnId = -1;
  private pingAt = 0;

  constructor(world: CollisionWorld, transport: Transport, interpTicks = 6) {
    this.mover = new PlayerMover(world);
    this.transport = transport;
    this.interp = interpTicks;
    transport.onData = (d) => this.receive(d);
  }

  get alive(): boolean { return !!this.snap && (this.snap.self.flags & PF.ALIVE) !== 0; }
  /** Match clock, seconds. */
  get time(): number { return this.snap ? this.snap.time + Math.max(0, this.serverTick - this.snap.tick) * TICK_DT : 0; }
  private serverTick = 0;

  send(m: ClientMsg): void { this.transport.send(JSON.stringify(m)); }
  close(): void { this.transport.onClose = null; this.transport.close(); }

  /** Read nothing more until `release`. */
  hold(): void { this.held = []; }
  setWorld(world: CollisionWorld): void { this.mover = new PlayerMover(world); }
  release(): void { const all = this.held ?? []; this.held = null; for (const d of all) this.transport.onData?.(d); }

  private receive(d: string | ArrayBuffer | Uint8Array): void {
    if (this.held) {
      // Snapshots are complete: only the newest matters. What happened in between is over.
      if (typeof d !== 'string') this.held = this.held.filter((h) => typeof h === 'string');
      else if (d.startsWith('{"t":"ev"') || d.startsWith('{"t":"radio"')) return;
      this.held.push(d);
      return;
    }
    if (typeof d !== 'string') {
      this.bytesIn += d.byteLength;
      this.onSnapshot(decodeSnapshot(d));
      return;
    }
    this.bytesIn += d.length;
    const m = JSON.parse(d) as ServerMsg;
    switch (m.t) {
      case 'welcome':
        if (this.id >= 0) { this.onMoved?.(d); break; }
        this.id = this.core.id = m.id;
        this.room = m.room;
        this.options = m.options;
        this.smokes = m.smokes;
        this.onWelcome?.();
        break;
      case 'match': this.match = m.m; this.onMatch?.(m.m); break;
      case 'roster': this.roster = m.r; break;
      case 'chat': this.onChat?.(m); break;
      case 'radio': this.onRadio?.(m); break;
      case 'vote': this.onVote?.(m.text); break;
      case 'pong': this.rtt = performance.now() - m.c; break;
      case 'error': this.onError?.(m.msg); break;
      case 'ev':
        for (const e of m.e) {
          // Things other players do are shown when their delayed body does them; anything about me is shown now.
          if (this.isRemoteAction(e)) this.delayed.push({ tick: m.tick, e });
          else this.onEvent?.(e);
        }
        break;
    }
  }

  private isRemoteAction(e: GameEvent): boolean {
    switch (e.type) {
      case 'shot': case 'impact': return e.shooter !== this.id;
      case 'melee': case 'reload': case 'throw': return e.player !== this.id;
      case 'damage': case 'kill': return (e.type === 'damage' ? e.attacker : e.killer) !== this.id && e.victim !== this.id;
      case 'bounce': case 'explode': return true;
      default: return false;
    }
  }

  private onSnapshot(s: Snapshot): void {
    if (this.snap && s.tick <= this.snap.tick) return;
    this.snap = s;
    this.buffer.push(s);
    if (this.adapt) this.fitDelay(performance.now() - s.tick * TICK_DT * 1000);
    if (this.buffer.length > 40) this.buffer.shift();
    this.serverTick = Math.max(this.serverTick, s.tick);
    if (Math.abs(this.serverTick - s.tick) > 30) this.serverTick = s.tick;
    this.reconcile(s);
  }

  private fitDelay(at: number): void {
    // A second off means a pause or a new match: start over.
    if (Math.abs(at - this.early) > 1000) { this.early = at; this.late = 40; }
    // Clocks drift apart, so the earliest arrival is forgotten slowly. The latest one counts for some ten seconds.
    this.early = Math.min(this.early + 0.02, at);
    this.late = Math.max(this.late * 0.9965, at - this.early);
    this.interp = Math.max(4, Math.min(12, SNAPSHOT_EVERY + 1 + (this.late / 1000) * TICK_RATE));
  }

  private reconcile(s: Snapshot): void {
    const c = this.core, me = s.self;
    while (this.pending.length && this.pending[0].seq <= s.ack) this.pending.shift();
    const px = c.move.pos.x, py = c.move.pos.y, pz = c.move.pos.z;
    // Adopt the server state, then replay what it has not seen yet.
    c.move = me.move;
    c.armory = me.armory;
    if (me.spawnId !== this.spawnId) {
      this.spawnId = me.spawnId;
      this.pending.length = 0;
      this.error.x = this.error.y = this.error.z = 0;
      copyPos(this.prevPos, c.move.pos);
      this.prevEye = c.move.eyeHeight;
      this.onSpawn?.(me.yaw);
      return;
    }
    if (!(me.flags & PF.ALIVE)) { this.pending.length = 0; copyPos(this.prevPos, c.move.pos); return; }
    for (const cmd of this.pending) this.run(cmd, this.scratch);
    const dx = px - c.move.pos.x, dy = py - c.move.pos.y, dz = pz - c.move.pos.z, d = Math.hypot(dx, dy, dz);
    if (d < 0.01) return;
    if (d > 0.1) this.corrections++;
    if (d > 96) { this.error.x = this.error.y = this.error.z = 0; copyPos(this.prevPos, c.move.pos); return; }
    this.error.x += dx; this.error.y += dy; this.error.z += dz;
    this.prevPos.x -= dx; this.prevPos.y -= dy; this.prevPos.z -= dz;
  }

  private run(cmd: UserCmd, out: WeaponEvent[]): void {
    out.length = 0;
    this.others.length = 0;
    for (const p of this.snap!.players) if (p.flags & PF.ALIVE) this.others.push(p);
    stepPlayer(this.mover, this.weapons, this.core, cmd, {
      frozen: this.match?.phase === 'freeze', busy: (this.snap!.self.flags & PF.BUSY) !== 0, others: this.others,
    }, out);
  }

  /** Predict one tick from local input and send it. Weapon events are for local feedback. */
  tick(input: UserCmd, events: WeaponEvent[]): void {
    events.length = 0;
    const now = performance.now();
    if (now > this.pingAt) { this.pingAt = now + 1000; this.send({ t: 'ping', c: now }); }
    if (!this.snap || this.id < 0 || !this.alive) return;
    input.seq = ++this.seq;
    input.rt = this.renderTick;
    const cmd = quantizeCmd(copyCmd(createCmd(), input));
    copyPos(this.prevPos, this.core.move.pos);
    this.prevEye = this.core.move.eyeHeight;
    this.run(cmd, events);
    this.pending.push(cmd);
    if (this.pending.length > 120) this.pending.shift();
    this.transport.send(encodeCmds(this.writer, [cmd]));
  }

  /** Advance playback clocks by real time and release events that are now due. */
  frame(dt: number): void {
    const k = Math.exp(-dt * 14);
    this.error.x *= k; this.error.y *= k; this.error.z *= k;
    if (!this.snap) return;
    this.serverTick += dt * TICK_RATE;
    if (this.serverTick > this.snap.tick + 20) this.serverTick = this.snap.tick + 20;
    const target = this.snap.tick - this.interp;
    if (this.renderTick < 0 || Math.abs(target - this.renderTick) > 30) this.renderTick = target;
    // Nudge the playback rate instead of jumping when jitter shifts the target.
    const drift = target - this.renderTick;
    this.renderTick += dt * TICK_RATE * (1 + Math.max(-0.15, Math.min(0.15, drift * 0.03)));
    for (let i = 0; i < this.delayed.length;) {
      if (this.delayed[i].tick <= this.renderTick + 1) { const { e } = this.delayed.splice(i, 1)[0]; this.onEvent?.(e); }
      else i++;
    }
  }

  private readonly shown = new Map<number, RemoteView>();
  /** Interpolated state of every other player at the playback time. Each player keeps one object, which is updated in place. */
  views(out: RemoteView[]): RemoteView[] {
    out.length = 0;
    const b = this.buffer, t = this.renderTick;
    while (b.length > 2 && b[1].tick <= t) b.shift();
    if (!b.length) return out;
    const a = b[0], n = b[1] ?? a, f = n === a ? 0 : Math.max(0, Math.min(1, (t - a.tick) / (n.tick - a.tick)));
    for (const q of n.players) {
      let p: NetPlayer = q, v = this.shown.get(q.id);
      for (const x of a.players) if (x.id === q.id && x.spawnId === q.spawnId) p = x;
      if (!v) this.shown.set(q.id, (v = { ...q }));
      const near = f < 0.5 ? p : q;
      v.flags = near.flags; v.spawnId = near.spawnId; v.weapon = near.weapon; v.health = near.health;
      v.x = p.x + (q.x - p.x) * f; v.y = p.y + (q.y - p.y) * f; v.z = p.z + (q.z - p.z) * f;
      v.yaw = p.yaw + ((((q.yaw - p.yaw + 540) % 360) + 360) % 360 - 180) * f; v.pitch = p.pitch + (q.pitch - p.pitch) * f;
      v.vx = p.vx + (q.vx - p.vx) * f; v.vz = p.vz + (q.vz - p.vz) * f;
      out.push(v);
    }
    return out;
  }

  /** Interpolated grenades in flight. */
  projectiles(): Snapshot['projectiles'] {
    const a = this.buffer[0], n = this.buffer[1];
    if (!a || !n) return a?.projectiles ?? [];
    const f = Math.max(0, Math.min(1, (this.renderTick - a.tick) / (n.tick - a.tick)));
    return n.projectiles.map((q) => {
      const p = a.projectiles.find((x) => x.id === q.id);
      return p ? { ...q, x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, z: p.z + (q.z - p.z) * f } : q;
    });
  }
}

function copyPos(o: Vec3, p: Vec3): void { o.x = p.x; o.y = p.y; o.z = p.z; }
