import { randomInt } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { getMap, mapId, type MapId } from '@sandline/shared/map/index.ts';
import { CollisionWorld } from '@sandline/shared/physics/world.ts';
import { NavGrid } from '@sandline/shared/game/nav.ts';
import { TICK_RATE } from '@sandline/shared/config/movement.ts';
import { Room, cleanText, type Conn, type MatchResult } from '@sandline/shared/net/room.ts';
import type { ClientMsg, RoomOptions } from '@sandline/shared/net/protocol.ts';
import type { OpenMatch } from '@sandline/shared/net/lobby.ts';
import { RULES } from '@sandline/shared/game/rules.ts';
import { ipOf } from './address.ts';
import { Lobby } from './lobby.ts';

const MAX_ROOMS = 40;
/** High enough for a whole tournament behind one address. */
const MAX_PER_IP = 200;
const EMPTY_TTL = 60_000;
/** A tournament match in progress outlives a network failure at the venue. */
const CUP_TTL = 15 * 60_000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface Client extends Conn { ws: WebSocket; room: Room | null; alive: boolean; pingAt: number; bad: number; ip: string; lobby: string }

/** Owns rooms, sockets and the clock. All game rules live in the shared package. */
export class GameServer {
  private readonly rooms = new Map<string, Room>();
  private readonly emptySince = new Map<string, number>();
  private readonly clients = new Set<Client>();
  /** Who opened each match, for the server list. */
  private readonly titles = new WeakMap<Room, string>();
  private readonly wss: WebSocketServer;
  private readonly lobby: Lobby;
  /** Paths for bots, worked out the first time a map is played. */
  private readonly navs = new Map<MapId, NavGrid>();
  private readonly timers: NodeJS.Timeout[] = [];
  private last = performance.now();
  private acc = 0;

  private readonly onResult: ((r: MatchResult) => void) | null;

  /** `onResult` gets the outcome of every tournament match, `onPerf` how the game runs for the players. */
  constructor(http: Server, onResult: ((r: MatchResult) => void) | null = null, onPerf: ((line: string) => void) | null = null) {
    this.onResult = onResult;
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
    this.lobby = new Lobby(() => this.list(), onPerf);
    http.on('upgrade', (req: IncomingMessage, socket, head) => {
      const path = (req.url ?? '').split('?')[0];
      if (path !== '/ws' && path !== '/lobby') { socket.destroy(); return; }
      this.wss.handleUpgrade(req, socket, head, (ws) => { if (path === '/ws') this.connect(ws, ipOf(req)); else this.lobby.connect(ws, req); });
    });
    this.timers.push(setInterval(() => this.loop(), 4), setInterval(() => this.housekeeping(), 3000));
  }

  /** Open matches with someone in them, fullest first. */
  list(): OpenMatch[] {
    return [...this.rooms.values()].filter((r) => r.options.open && r.humans > 0).sort((a, b) => b.humans - a.humans)
      .map((r) => ({ code: r.code, title: this.titles.get(r) ?? 'Open match', mode: r.options.mode, map: r.options.map, humans: r.humans, bots: r.sim.players.length - r.humans, max: RULES.teamSize * 2, round: r.sim.match.round, score: [r.sim.match.scoreT, r.sim.match.scoreCT] }));
  }

  close(): void {
    for (const t of this.timers) clearInterval(t);
    for (const c of this.clients) c.ws.close(1001, 'Server shutting down');
    this.lobby.close();
    this.wss.close();
  }

  private loop(): void {
    const now = performance.now();
    this.acc += now - this.last;
    this.last = now;
    const dt = 1000 / TICK_RATE;
    if (this.acc > dt * 15) this.acc = dt; // the process was suspended: do not fast-forward
    while (this.acc >= dt) {
      this.acc -= dt;
      for (const r of this.rooms.values()) {
        if (!r.humans) continue;
        try { r.tick(); } catch (e) {
          // One broken match must not take the others down.
          console.error(`[room ${r.code}] crashed`, e);
          for (const c of this.clients) if (c.room === r) c.ws.close(1011, 'Match crashed');
          this.rooms.delete(r.code);
        }
      }
    }
  }

  private housekeeping(): void {
    const now = Date.now();
    for (const c of this.clients) {
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      c.pingAt = performance.now();
      c.ws.ping();
    }
    for (const r of this.rooms.values()) {
      if (r.humans) this.emptySince.delete(r.code);
      else if (!this.emptySince.has(r.code)) this.emptySince.set(r.code, now);
      else if (now - this.emptySince.get(r.code)! > (r.playing ? CUP_TTL : EMPTY_TTL)) { this.rooms.delete(r.code); this.emptySince.delete(r.code); }
    }
  }

  private connect(ws: WebSocket, ip: string): void {
    if ([...this.clients].filter((c) => c.ip === ip).length >= MAX_PER_IP) { ws.close(1008, 'Too many connections'); return; }
    ws.binaryType = 'nodebuffer';
    const c: Client = {
      ws, room: null, alive: true, pingAt: 0, bad: 0, ip, lobby: '',
      send: (d) => { if (ws.readyState === WebSocket.OPEN) ws.send(d); },
      congested: () => ws.bufferedAmount > 64 * 1024,
      close: (why) => ws.close(4000, why),
    };
    this.clients.add(c);
    const idle = setTimeout(() => { if (!c.room) ws.close(1008, 'No join'); }, 10_000);
    ws.on('pong', () => { c.alive = true; c.room?.setRtt(c, performance.now() - c.pingAt); });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => { clearTimeout(idle); this.clients.delete(c); c.room?.leave(c); c.room = null; if (c.lobby) this.lobby.setRoom(c.lobby, null); });
    ws.on('message', (data, isBinary) => {
      const raw = data as Buffer;
      if (c.room) {
        if (!c.room.receive(c, isBinary ? raw : raw.toString('utf8')) && ++c.bad > 20) ws.close(1008, 'Bad messages');
        return;
      }
      const err = isBinary ? 'Bad join' : this.join(c, raw.toString('utf8'));
      if (err) { c.send(JSON.stringify({ t: 'error', msg: err })); ws.close(1008, 'Join refused'); }
    });
  }

  private join(c: Client, text: string): string | null {
    let m: ClientMsg;
    try { m = JSON.parse(text) as ClientMsg; } catch { return 'Bad join'; }
    if (!m || m.t !== 'join') return 'Bad join';
    let room: Room | undefined;
    if (typeof m.room === 'string' && m.room) {
      room = this.rooms.get(m.room.toUpperCase());
      if (!room) return 'No match with that code. It may have ended.';
    } else if (m.create) room = this.create(sanitize(m.create));
    else {
      const mode = m.mode === 'tdm' ? 'tdm' : 'bomb', map = mapId(m.map);
      room = [...this.rooms.values()].filter((r) => r.options.open && !r.full && r.humans > 0 && r.options.mode === mode && r.options.map === map).sort((a, b) => b.humans - a.humans)[0]
        ?? this.create({ map, mode, difficulty: 'normal', bots: 5, open: true });
    }
    if (!room) return 'The server is full. Try again later.';
    const err = room.join(c, m);
    if (!err) {
      c.room = room;
      if (!this.titles.has(room)) this.titles.set(room, `${cleanText(m.name, 16) || 'Player'}'s match`);
      if (typeof m.lobby === 'string') { c.lobby = m.lobby; this.lobby.setRoom(c.lobby, room); }
    }
    return err;
  }

  private navOf(id: MapId): NavGrid {
    let nav = this.navs.get(id);
    if (!nav) { const map = getMap(id); this.navs.set(id, (nav = new NavGrid(new CollisionWorld(map.brushes), map.spawns.map((s) => s.pos)))); }
    return nav;
  }

  private create(o: RoomOptions): Room | undefined {
    if (this.rooms.size >= MAX_ROOMS) return undefined;
    let code = '';
    do code = Array.from({ length: 5 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join(''); while (this.rooms.has(code));
    const map = getMap(o.map);
    const r = new Room(code, map, o, this.navOf(o.map));
    r.navFor = (id) => this.navOf(id);
    r.onResult = this.onResult;
    this.rooms.set(code, r);
    return r;
  }
}

function sanitize(o: Partial<RoomOptions>): RoomOptions {
  return {
    // A match somebody opens is for people only. Bots play in practice and in matches opened by Play now.
    bots: 0,
    map: mapId(o.map),
    mode: o.mode === 'tdm' ? 'tdm' : 'bomb',
    difficulty: o.difficulty === 'easy' || o.difficulty === 'hard' ? o.difficulty : 'normal',
    open: o.open === true,
    cup: true,
    watch: o.watch === true,
  };
}
