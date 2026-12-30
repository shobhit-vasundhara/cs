import type { MapDef } from '../map/types.ts';
import { getMap, MAPS, type MapId } from '../map/index.ts';
import { findMap, findNamed, parseCommand, sideOf, COMMANDS } from './commands.ts';
import { BUY_ITEMS } from '../weapons/defs.ts';
import { GameSim, type GameEvent, type SimPlayer } from '../game/sim.ts';
import type { NavGrid } from '../game/nav.ts';
import { FIRE_IN_THE_HOLE, RADIO } from '../game/radio.ts';
import { TICK_DT, TICK_RATE } from '../config/movement.ts';
import { RULES, otherTeam, type TeamId } from '../game/rules.ts';
import { MSG_CMD, PF, PROTOCOL, SNAPSHOT_EVERY, Writer, decodeCmds, encodeSnapshot, type ClientMsg, type NetPlayer, type RoomOptions, type RosterRow, type ServerMsg } from './protocol.ts';

/** Transport for one client: a WebSocket on the server, a function call offline. */
export interface Conn {
  send(data: string | Uint8Array<ArrayBuffer>): void;
  /** True when the socket is backed up: skip snapshots, newer ones will follow. */
  congested?(): boolean;
  close?(reason: string): void;
}

interface Member { conn: Conn; player: SimPlayer; rtt: number; chatAt: number; radioAt: number; actAt: number; tokens: number;
  /** Match time of the last message. */
  heard: number }

/** Outcome of a hosted match, sides as they stood at the end. */
export interface MatchResult {
  code: string; map: string; winner: TeamId | ''; score: Record<TeamId, number>;
  players: { name: string; team: TeamId; kills: number; deaths: number; assists: number; headshots: number }[];
}

/** A question put to everyone in the match. */
interface Vote { text: string; run: () => void; yes: Set<Conn>; no: Set<Conn>; until: number }

const VOTE_TICKS = 30 * TICK_RATE;
const SIDE = { T: 'the Terrorists', CT: 'the Counter-Terrorists' } as const;
const MAPS_LINE = MAPS.map((m) => m.title).join(', ');
/** Places for people who only watch, on top of the players. */
const MAX_WATCHERS = 10;
const BOT_NAMES = ['Viktor', 'Oskar', 'Marek', 'Dane', 'Ilya', 'Reyes', 'Tomas', 'Kaz', 'Bruno', 'Sefa', 'Nils', 'Anton', 'Milo', 'Jonas', 'Pavel', 'Rook'];

/**
 * One match and the clients in it. Knows nothing about sockets or timers: call
 * `tick()` 60 times a second. The page runs one of these directly for offline
 * practice, so offline and online play exercise the same code.
 */
export class Room {
  readonly code: string;
  /** Replaced when the map or the game type changes. */
  sim: GameSim;
  options: RoomOptions;
  /** Practice in one page: the player there decides everything. */
  solo = false;
  /** Paths for bots on another map, when somebody has them ready. */
  navFor: ((id: MapId) => NavGrid | undefined) | null = null;
  readonly members = new Map<Conn, Member>();
  private readonly events: GameEvent[] = [];
  private pending: GameEvent[] = [];
  private sentMatch = 0;
  private lastRoster = '';
  private readonly writer = new Writer();
  /** Hosted match: called once when a match is decided. */
  onResult: ((r: MatchResult) => void) | null = null;
  /** Hosted match: past the warm-up, until the result has been shown. */
  private live = false;
  /** Hosted match: whose browser holds which seat, and the pause time left for it. */
  private readonly seats = new Map<SimPlayer, { key: string; pause: number }>();
  /** The host asked for a pause. */
  private held = false;
  private vote: Vote | null = null;
  /** Removed players may come back after a while. */
  private readonly kicked = new Map<string, number>();
  /** Ticks since the room opened. Unlike the match clock it never starts over. */
  private age = 0;
  private movedAt = -999;
  /** Key of whoever opened the match; null before that. */
  private creator: string | null = null;

  constructor(code: string, map: MapDef, options: RoomOptions, nav?: NavGrid) {
    this.code = code;
    this.options = options;
    this.sim = new GameSim(map, { mode: options.mode, difficulty: options.difficulty, botsShoot: true }, nav);
    this.sim.gate = this.sim.overtime = options.cup === true;
    this.fillBots();
    this.sim.restartMatch();
  }

  /** A hosted match is being played, perhaps with everyone cut off right now. */
  get playing(): boolean { return this.live; }
  get humans(): number { return this.members.size; }
  /** No place left to play; watching may still work. */
  get full(): boolean { return this.count('T', false) + this.count('CT', false) >= RULES.teamSize * 2; }

  /** Returns an error message, or null when joined. */
  join(conn: Conn, msg: Extract<ClientMsg, { t: 'join' }>): string | null {
    if (msg.v !== PROTOCOL) return 'Your game is out of date. Reload the page.';
    const spec = msg.team === 'spec';
    const key = typeof msg.key === 'string' && /^[0-9a-f]{32}$/.test(msg.key) ? msg.key : '';
    if (key && this.age < (this.kicked.get(key) ?? 0)) return 'You were removed from this match. Try again in a minute.';
    if (this.options.cup) {
      if (this.live && !spec && this.takeSeat(conn, key)) return null;
      if (spec && !this.options.watch && this.creator !== null && (!key || key !== this.creator)) return 'This match does not allow spectators.';
    }
    if (spec ? this.humans >= RULES.teamSize * 2 + MAX_WATCHERS : this.full) return 'That match is full.';
    const first = this.humans === 0;
    const team = this.pickTeam(msg.team);
    if (!spec) this.makeSpace(team);
    const p = this.sim.addPlayer(this.uniqueName(cleanText(msg.name, 16) || 'Player'), team, false, spec);
    this.creator ??= key;
    this.seats.set(p, { key, pause: RULES.cupPause });
    this.enter(conn, p);
    this.fillBots();
    if (first && !this.live) this.sim.restartMatch();
    this.send(conn, { t: 'match', m: this.sim.match });
    this.lastRoster = '';
    return null;
  }

  private enter(conn: Conn, player: SimPlayer): void {
    this.members.set(conn, { conn, player, rtt: 0, chatAt: -9, radioAt: -9, actAt: 0, tokens: 40, heard: this.sim.time });
    this.send(conn, { t: 'welcome', id: player.id, room: this.code, options: this.options, smokes: this.sim.smokes });
  }

  /** Give a player of a running hosted match the seat back. */
  private takeSeat(conn: Conn, key: string): boolean {
    if (!key) return false;
    const mine = [...this.seats].filter(([p, s]) => s.key === key && !p.spec).map(([p]) => p);
    // Broken connections look open for some seconds. One that still talks is another player in the same browser.
    const silent = (q: SimPlayer) => [...this.members.values()].some((m) => m.player === q && this.sim.time - m.heard > 2);
    const p = mine.find((q) => q.away) ?? mine.find(silent);
    if (!p) return false;
    for (const m of this.members.values()) {
      if (m.player !== p) continue;
      this.members.delete(m.conn);
      this.sim.bench(p);
      m.conn.close?.('You joined again from another page');
      break;
    }
    this.sim.unbench(p);
    this.enter(conn, p);
    this.send(conn, { t: 'match', m: this.sim.match });
    this.lastRoster = '';
    this.notice(`${p.name} is back.`);
    return true;
  }

  leave(conn: Conn): void {
    const m = this.members.get(conn);
    if (!m) return;
    this.members.delete(conn);
    this.vote?.yes.delete(conn);
    this.vote?.no.delete(conn);
    this.lastRoster = '';
    if (this.live && !m.player.spec) {
      this.sim.bench(m.player);
      this.notice(`${m.player.name} lost the connection. The seat is kept.`);
      return;
    }
    this.seats.delete(m.player);
    this.sim.removePlayer(m.player.id);
    this.fillBots();
    this.lastRoster = '';
  }

  /** Handle one message from an untrusted client. Returns false if it is garbage. */
  receive(conn: Conn, data: string | Uint8Array): boolean {
    const m = this.members.get(conn);
    if (!m) return false;
    m.heard = this.sim.time;
    if (typeof data !== 'string') {
      if (data[0] !== MSG_CMD) return false;
      const cmds = decodeCmds(data);
      if (!cmds) return false;
      for (const c of cmds) this.sim.enqueue(m.player, c);
      return true;
    }
    if (--m.tokens < 0) return true; // rate limited: drop
    let msg: ClientMsg;
    try { msg = JSON.parse(data) as ClientMsg; } catch { return false; }
    if (typeof msg !== 'object' || msg === null) return false;
    const p = m.player;
    switch (msg.t) {
      case 'buy': {
        const id = msg.id;
        if (BUY_ITEMS.some((i) => i.id === id)) this.sim.buy(p, id);
        return true;
      }
      case 'sell': this.sim.sell(p, msg.id); return true;
      case 'drop': {
        const slot = p.armory.active;
        if (p.alive && !p.action && (slot === 0 || slot === 1 || slot === 4)) { this.sim.dropWeapon(p, slot); p.actionStart = this.sim.time; }
        return true;
      }
      case 'ready':
        if (this.options.cup && !this.live && !p.spec) { p.ready = msg.on === true; this.lastRoster = ''; }
        return true;
      case 'start': if (m === this.host()) this.start(m); return true;
      case 'team': this.switchTeam(m, msg.team); return true;
      case 'chat': {
        const text = cleanText(msg.text, 120);
        if (!text) return true;
        if (parseCommand(text)) { this.command(m, text); return true; }
        if (this.sim.time < m.chatAt + 0.7) return true;
        m.chatAt = this.sim.time;
        // Spectators see both sides, so during a hosted match the players do not hear them.
        const team = msg.team === true, quiet = this.live && p.spec;
        for (const o of this.members.values()) if ((!quiet || o.player.spec) && (!team || (o.player.team === p.team && o.player.spec === p.spec))) this.send(o.conn, { t: 'chat', from: p.name, id: p.id, team: team ? p.team : '', text });
        return true;
      }
      case 'radio':
        // The last entry is automatic, so it cannot be asked for.
        if (!Number.isInteger(msg.n) || msg.n < 0 || msg.n >= RADIO.length - 1 || !p.alive || this.sim.time < m.radioAt + 1.5) return true;
        m.radioAt = this.sim.time;
        this.radio(p, msg.n);
        return true;
      case 'ping':
        if (typeof msg.c === 'number') this.send(conn, { t: 'pong', c: msg.c, rtt: p.ping });
        return true;
      default: return false;
    }
  }

  setRtt(conn: Conn, ms: number): void {
    const m = this.members.get(conn);
    if (m) m.player.ping = Math.min(999, Math.round(ms));
  }

  tick(): void {
    this.events.length = 0;
    this.age++;
    this.countVotes();
    if (this.options.cup) this.stepCup();
    this.sim.step(this.events);
    for (const e of this.events) {
      if (this.live && e.type === 'round' && e.what === 'over') this.onResult?.(this.result());
      this.pending.push(e);
      const by = e.type === 'throw' && this.sim.byId(e.player);
      if (by) this.radio(by, RADIO.indexOf(FIRE_IN_THE_HOLE));
    }
    if (this.sim.tick % 6 === 0) for (const m of this.members.values()) m.tokens = Math.min(40, m.tokens + 1);
    if (this.sim.matchVersion !== this.sentMatch) {
      this.sentMatch = this.sim.matchVersion;
      const s = JSON.stringify({ t: 'match', m: this.sim.match } satisfies ServerMsg);
      for (const m of this.members.values()) m.conn.send(s);
    }
    if (this.sim.tick % 15 === 0) this.sendRoster();
    if (this.sim.tick % SNAPSHOT_EVERY) return;
    const evs = this.pending;
    this.pending = [];
    for (const m of this.members.values()) {
      const mine = evs.length ? evs.map((e) => filterEvent(e, m.player.id)).filter((e) => e !== null) : [];
      if (mine.length) m.conn.send(JSON.stringify({ t: 'ev', tick: this.sim.tick, e: mine } satisfies ServerMsg, round));
      if (!m.conn.congested?.()) m.conn.send(this.snapshotFor(m.player));
    }
  }

  // ---------------------------------------------------------------- internals

  /** Who may start the match: its creator, or while they are gone whoever has been here longest. */
  private host(): Member | undefined {
    if (!this.options.cup) return undefined;
    const all = [...this.members.values()];
    return all.find((m) => this.creator && this.seats.get(m.player)?.key === this.creator) ?? all[0];
  }

  private start(by: Member): void {
    const sim = this.sim;
    if (this.live) return;
    if (!this.count('T') || !this.count('CT')) { this.tell(by.conn, 'Each side needs at least one player.'); return; }
    this.live = true;
    this.held = false;
    sim.gate = sim.match.waiting = false;
    sim.restartMatch();
    this.lastRoster = '';
    this.notice(`${by.player.name} started the match. Sides are locked.`);
  }

  private endPause(): void {
    const m = this.sim.match;
    this.held = m.paused = false;
    m.pauseBy = ''; m.pauseEnds = 0;
  }

  /** Hosted match: pause for lost players, return to warm-up after the result. */
  private stepCup(): void {
    const sim = this.sim, m = sim.match, on = sim.players.filter((p) => !p.spec);
    if (!this.live) return;
    if (m.phase === 'over') {
      if (sim.time + TICK_DT < m.endsAt) return;
      this.live = false;
      this.endPause();
      sim.gate = true;
      for (const p of on) {
        p.ready = false;
        if (p.away) { this.seats.delete(p); sim.removePlayer(p.id); } else this.seats.get(p)!.pause = RULES.cupPause;
      }
      this.lastRoster = '';
      return;
    }
    const gone = m.phase === 'freeze' ? on.filter((p) => p.away) : [];
    // With nobody left at all the match stands still, whatever time was used.
    const hold = (this.held && m.phase === 'freeze') || gone.length > 0 && (gone.length === on.length || gone.some((p) => this.seats.get(p)!.pause > 0));
    if (hold) {
      for (const p of gone) this.seats.get(p)!.pause -= TICK_DT;
      m.endsAt += TICK_DT;
      m.buyUntil += TICK_DT;
    }
    // The clock and the time that is left run at the same pace, so this only changes when somebody leaves or comes back.
    const left = hold && !this.held ? Math.max(0, ...gone.map((p) => this.seats.get(p)!.pause)) : 0, ends = left ? sim.time + left : 0;
    if (Math.abs(ends - m.pauseEnds) > 0.5) { m.pauseEnds = ends; sim.matchVersion++; }
    if (hold === m.paused) return;
    m.paused = hold;
    if (!hold && m.phase === 'freeze') {
      m.endsAt = sim.time + RULES.freeze;
      m.buyUntil = m.endsAt + RULES.buyTime;
    }
    sim.matchVersion++;
  }

  private result(): MatchResult {
    const m = this.sim.match;
    return {
      code: this.code, map: this.options.map, winner: m.winner, score: { T: m.scoreT, CT: m.scoreCT },
      players: this.sim.players.filter((p) => !p.spec).map((p) => ({ name: p.name, team: p.team, kills: p.kills, deaths: p.deaths, assists: p.assists, headshots: p.headshots })),
    };
  }

  /** Line from the server in everyone's chat. */
  private notice(text: string): void { for (const m of this.members.values()) this.tell(m.conn, text); }
  private tell(c: Conn, text: string): void { this.send(c, { t: 'chat', from: '', id: -1, team: '', text }); }

  private send(c: Conn, m: ServerMsg): void { c.send(JSON.stringify(m)); }

  /** Teammates only, the speaker included. */
  private radio(p: SimPlayer, n: number): void {
    for (const o of this.members.values()) if (o.player.team === p.team && !o.player.spec) this.send(o.conn, { t: 'radio', from: p.name, id: p.id, n });
  }

  private count(team: TeamId, bots?: boolean): number {
    return this.sim.players.filter((p) => !p.spec && p.team === team && (bots === undefined || p.isBot === bots)).length;
  }

  private pickTeam(want: unknown): TeamId {
    const t = this.count('T', false), ct = this.count('CT', false);
    if ((want === 'T' || want === 'CT') && this.count(want, false) < RULES.teamSize) return want;
    return t < ct || (t === ct && Math.random() < 0.5) ? 'T' : 'CT';
  }

  private makeSpace(team: TeamId): void {
    if (this.count(team) < RULES.teamSize) return;
    const bots = this.sim.players.filter((p) => p.team === team && p.isBot);
    const b = bots.find((x) => !x.alive) ?? bots[0];
    if (b) this.sim.removePlayer(b.id);
  }

  private switchTeam(m: Member, want: unknown): void {
    const p = m.player, spec = want === 'spec';
    if (this.live) { this.tell(m.conn, 'Sides are locked while the match is played.'); return; }
    if (this.options.cup && spec && !this.options.watch && (!this.creator || this.seats.get(p)?.key !== this.creator)) { this.tell(m.conn, 'This match does not allow spectators.'); return; }
    const to = want === 'T' || want === 'CT' ? want : spec ? p.team : p.spec ? this.pickTeam('auto') : otherTeam(p.team);
    if (spec ? p.spec : to === p.team && !p.spec) return;
    if (!spec && this.count(to, false) >= RULES.teamSize) { this.tell(m.conn, 'That side is full.'); return; }
    if (this.sim.time < m.actAt) return;
    m.actAt = this.sim.time + 3;
    this.place(p, to, spec);
  }

  /** Put someone on a side, or among those who watch. They come in fresh. */
  private place(p: SimPlayer, to: TeamId, spec: boolean): void {
    p.spec = true; // not counted while places are sorted out
    if (!spec) this.makeSpace(to);
    if (p.alive) { p.alive = false; if (p.armory.slots[4]) this.sim.dropWeapon(p, 4, 0); }
    p.diedAt = this.sim.time;
    p.respawnAt = this.sim.time + 1;
    p.team = to;
    p.spec = spec;
    p.ready = false;
    this.fillBots();
    this.lastRoster = '';
  }

  // ---------------------------------------------------------------- chat commands

  /** One line that starts with / or !. Everything is checked here: the page only helps with typing. */
  private command(m: Member, line: string): void {
    const c = parseCommand(line)!, p = m.player, say = (text: string) => this.tell(m.conn, text), cup = this.options.cup === true, match = this.sim.match;
    const def = COMMANDS.find((k) => k.name === c.name);
    if (!def) { say(`Unknown command: /${c.typed}. Type /help for the list.`); return; }
    const boss = this.solo || m === this.host();
    if (def.host && !boss && !(def.vote && !cup)) {
      const h = this.host();
      say(h ? `Only the host can use /${def.name}. The host is ${h.player.name}.` : 'That works only in a match you create.');
      return;
    }
    /** At once for the host. In a match nobody owns the others are asked. */
    const decide = (text: string, run: () => void) => {
      if (boss) { run(); return; }
      if (this.vote) { say('A vote is already running.'); return; }
      this.vote = { text, run, yes: new Set([m.conn]), no: new Set(), until: this.age + VOTE_TICKS };
      if (this.members.size > 1) {
        this.notice(`${p.name} started a vote: ${text}? Type /yes or /no.`);
        for (const o of this.members.values()) if (o !== m) this.send(o.conn, { t: 'vote', text: `${text}?` });
      }
      this.countVotes();
    };
    const who = (name: string) => {
      const t = findNamed([...this.members.values()].map((o) => o.player), name);
      if (!t) say(name ? `No single player matches "${name}".` : `Write it like this: /${def.name} ${def.args}`);
      return t;
    };
    const usage = () => say(`Write it like this: /${def.name} ${def.args}`);
    const onOff = () => (/^(on|yes|1)$/i.test(c.arg) ? true : /^(off|no|0)$/i.test(c.arg) ? false : null);

    switch (def.name) {
      case 'map': {
        const to = findMap(c.arg);
        if (!to) { say(`Maps: ${MAPS_LINE}`); return; }
        if (to.id === this.options.map) { say(`This is ${to.title} already.`); return; }
        if (this.busy(say)) return;
        decide(`Change map to ${to.title}`, () => this.move({ map: to.id }, `Map changed to ${to.title}.`));
        return;
      }
      case 'mode': {
        const mode = /^(tdm|dm|death.*)$/i.test(c.arg) ? 'tdm' : /^(bomb|defus.*)$/i.test(c.arg) ? 'bomb' : null, label = mode === 'tdm' ? 'team deathmatch' : 'bomb defusal';
        if (!mode) { usage(); return; }
        if (mode === this.options.mode) { say(`This is ${label} already.`); return; }
        if (this.busy(say)) return;
        decide(`Change game to ${label}`, () => this.move({ mode }, `Game changed to ${label}.`));
        return;
      }
      case 'restart':
        if (cup && !this.live) { say('The match has not started. Type /start.'); return; }
        decide('Restart the match', () => {
          for (const s of this.seats.values()) s.pause = RULES.cupPause;
          this.endPause();
          this.sim.restartMatch();
          this.lastRoster = '';
          this.notice('Match restarted.');
        });
        return;
      case 'kick': {
        const t = who(c.arg);
        if (!t) return;
        if (t === p) { say('Use Disconnect in the menu to leave.'); return; }
        decide(`Remove ${t.name}`, () => this.kick(t));
        return;
      }
      case 'start':
        if (!cup) say('This match runs by itself. Type /restart to start again.');
        else if (this.live) say('The match is running already.');
        else this.start(m);
        return;
      case 'warmup':
        if (!this.live) { say('No match is running.'); return; }
        this.live = false;
        this.endPause();
        this.sim.gate = true;
        for (const q of this.sim.players.filter((x) => x.away)) { this.seats.delete(q); this.sim.removePlayer(q.id); }
        for (const q of this.sim.players) q.ready = false;
        for (const s of this.seats.values()) s.pause = RULES.cupPause;
        this.sim.restartMatch();
        this.lastRoster = '';
        this.notice(`${p.name} ended the match. Back to the warm-up.`);
        return;
      case 'pause':
        if (!this.live) { say('Only a running match that you host can be paused.'); return; }
        if (match.mode === 'tdm') { say('Only bomb defusal can be paused, between two rounds.'); return; }
        if (this.held) { say('The pause is set already. Type /resume to go on.'); return; }
        this.held = true;
        match.pauseBy = p.name;
        this.sim.matchVersion++;
        this.notice(match.phase === 'freeze' ? `${p.name} paused the match.` : `${p.name} asked for a pause. It begins in the next freeze time.`);
        return;
      case 'resume':
        if (!this.held) { say('The match is not paused by you.'); return; }
        this.held = false;
        match.pauseBy = '';
        this.sim.matchVersion++;
        this.notice(`${p.name} ended the pause.`);
        return;
      case 'move': {
        const k = /^(.*)\s+(\S+)$/.exec(c.arg), side = k && sideOf(k[2]);
        if (!k || !side || side === 'auto') { usage(); return; }
        const t = who(k[1]);
        if (!t) return;
        if (this.live) { say('Sides are locked while the match is played.'); return; }
        const spec = side === 'spec', to = side === 'spec' ? t.team : side;
        if (spec ? t.spec : !t.spec && t.team === to) { say(`${t.name} is there already.`); return; }
        if (!spec && this.count(to, false) >= RULES.teamSize) { say('That side is full.'); return; }
        this.place(t, to, spec);
        this.notice(`${p.name} moved ${t.name} to ${spec ? 'the spectators' : SIDE[to]}.`);
        return;
      }
      case 'swap':
        if (!cup) { say('That works only in a match you create.'); return; }
        if (this.live) { say('Sides are locked while the match is played.'); return; }
        for (const q of this.sim.players.filter((x) => !x.spec)) { q.spec = true; this.place(q, otherTeam(q.team), false); }
        this.notice(`${p.name} swapped the sides.`);
        return;
      case 'host': {
        const t = who(c.arg);
        if (!t) return;
        const key = this.seats.get(t)?.key;
        if (!cup || !key) { say(cup ? `${t.name} cannot be the host.` : 'That works only in a match you create.'); return; }
        this.creator = key;
        this.lastRoster = '';
        this.notice(`${t.name} is the host now.`);
        return;
      }
      case 'private': case 'spectators': {
        const on = onOff();
        if (!cup) { say('That works only in a match you create.'); return; }
        if (on === null) { usage(); return; }
        this.options = { ...this.options, ...(def.name === 'private' ? { open: !on } : { watch: on }) };
        this.notice(def.name === 'private' ? (on ? 'The match is private: join by invite or code.' : 'The match is in the server list now.') : on ? 'Spectators may watch now.' : 'No new spectators from now on.');
        return;
      }
      case 'bots': {
        const n = Number(c.arg);
        if (!this.solo) { say('Bots play only in practice.'); return; }
        if (!Number.isInteger(n) || n < 1 || n > RULES.teamSize) { usage(); return; }
        this.options = { ...this.options, bots: n };
        this.fillBots();
        this.lastRoster = '';
        say(`${n} against ${n}.`);
        return;
      }
      case 'skill': {
        const d = (['easy', 'normal', 'hard'] as const).find((x) => x === c.arg.toLowerCase());
        if (!this.solo) { say('Bots play only in practice.'); return; }
        if (!d) { usage(); return; }
        this.options = { ...this.options, difficulty: d };
        this.sim.options.difficulty = d;
        say(`Bot skill: ${d}.`);
        return;
      }
      case 'team': {
        const side = sideOf(c.arg);
        if (side) this.switchTeam(m, side); else usage();
        return;
      }
      case 'ready':
        if (!cup || this.live || p.spec) { say('There is no warm-up to be ready in.'); return; }
        p.ready = !p.ready;
        this.lastRoster = '';
        this.notice(`${p.name} is ${p.ready ? 'ready' : 'not ready'}.`);
        return;
      case 'name': {
        const name = cleanText(c.arg, 16);
        if (!name) { usage(); return; }
        if (name === p.name) return;
        if (cup && this.live) { say('Names are fixed while the match is played.'); return; }
        if (this.sim.time < m.actAt) { say('Wait a few seconds.'); return; }
        m.actAt = this.sim.time + 3;
        const old = p.name;
        p.name = '';
        p.name = this.uniqueName(name);
        this.lastRoster = '';
        this.notice(`${old} is now ${p.name}.`);
        return;
      }
      case 'score': say(`Terrorists ${match.scoreT} : ${match.scoreCT} Counter-Terrorists${match.mode === 'bomb' && !match.waiting ? `, round ${match.round}` : ''}.`); return;
      case 'timeleft': {
        const s = Math.max(0, Math.ceil(match.endsAt - this.sim.time)), clock = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
        say(match.waiting ? 'Warm-up: the clock stands still.' : match.mode === 'bomb' ? `${clock} left in this round. First to ${RULES.winScore} rounds wins.` : `${clock} left. First to ${RULES.tdmScore} kills wins.`);
        return;
      }
      case 'rs':
        if (cup && this.live) { say('Scores count in this match.'); return; }
        p.kills = p.deaths = p.assists = p.headshots = p.shots = p.hits = 0;
        this.lastRoster = '';
        say('Your score is reset.');
        return;
      case 'yes': case 'no': {
        const v = this.vote;
        if (!v) { say('There is no vote now.'); return; }
        (def.name === 'yes' ? v.no : v.yes).delete(m.conn);
        (def.name === 'yes' ? v.yes : v.no).add(m.conn);
        this.countVotes();
        return;
      }
      case 'help': say(COMMANDS.filter((k) => boss || !k.host).map((k) => `/${k.name}`).join(' ')); return;
      default: say('Your page is out of date. Reload it to use that.');
    }
  }

  /** A map or game change would throw a running hosted match away, and nobody may do it in a loop. */
  private busy(say: (text: string) => void): boolean {
    if (this.live) say('The match is being played. Type /warmup first.');
    else if (this.age < this.movedAt + 5 * TICK_RATE) say('Wait a few seconds.');
    else return false;
    return true;
  }

  /** Decided by more than half of the people here, or dropped when that cannot happen any more. */
  private countVotes(): void {
    const v = this.vote, n = this.members.size;
    if (!v) return;
    const won = v.yes.size > n / 2;
    if (!won && v.no.size < n / 2 && this.age < v.until) return;
    this.vote = null;
    for (const o of this.members.values()) this.send(o.conn, { t: 'vote', text: '' });
    if (!won) this.notice(`Vote failed: ${v.text}.`);
    else v.run();
  }

  private kick(p: SimPlayer): void {
    const m = [...this.members.values()].find((o) => o.player === p);
    if (!m) return;
    const key = this.seats.get(p)?.key;
    if (key) this.kicked.set(key, this.age + 60 * TICK_RATE);
    this.members.delete(m.conn);
    this.seats.delete(p);
    this.sim.removePlayer(p.id);
    this.fillBots();
    this.lastRoster = '';
    this.notice(`${p.name} was removed.`);
    m.conn.close?.('You were removed from the match');
  }

  /** Same people, same sides, new map or game type. */
  private move(to: Partial<RoomOptions>, text: string): void {
    const old = this.sim, o = (this.options = { ...this.options, ...to }), same = o.map === old.map.name;
    this.movedAt = this.age;
    this.sim = new GameSim(same ? old.map : getMap(o.map), { mode: o.mode, difficulty: o.difficulty, botsShoot: true }, same ? old.nav : this.navFor?.(o.map));
    this.sim.gate = this.sim.overtime = o.cup === true;
    this.vote = null;
    this.pending = [];
    this.sentMatch = -1;
    this.lastRoster = '';
    const seats = new Map(this.seats);
    this.seats.clear();
    for (const m of this.members.values()) {
      const was = m.player, p = this.sim.addPlayer(was.name, was.team, false, was.spec);
      p.ping = was.ping;
      this.seats.set(p, seats.get(was) ?? { key: '', pause: RULES.cupPause });
      this.enter(m.conn, p);
    }
    this.fillBots();
    this.sim.restartMatch();
    for (const m of this.members.values()) this.send(m.conn, { t: 'match', m: this.sim.match });
    this.notice(text);
  }

  /** Keep each team at the configured size, humans first. */
  private fillBots(): void {
    for (const team of ['T', 'CT'] as const) {
      const want = Math.min(RULES.teamSize, this.options.bots);
      while (this.count(team) < want) this.sim.addPlayer(this.botName(), team, true);
      while (this.count(team) > Math.max(want, this.count(team, false))) {
        const b = this.sim.players.find((p) => p.team === team && p.isBot);
        if (!b) break;
        this.sim.removePlayer(b.id);
      }
    }
  }

  private botName(): string {
    const free = BOT_NAMES.filter((n) => !this.sim.players.some((p) => p.name === n));
    return free[(Math.random() * free.length) | 0] ?? 'Bot';
  }

  private uniqueName(n: string): string {
    let out = n;
    for (let i = 2; this.sim.players.some((p) => p.name === out); i++) out = `${n.slice(0, 13)}(${i})`;
    return out;
  }

  private sendRoster(): void {
    const host = this.host()?.player;
    const rows = this.sim.players.map((p): RosterRow => ({
      id: p.id, name: p.name, team: p.team, spec: p.spec, bot: p.isBot, alive: p.alive, ready: p.ready, away: p.away, host: p === host, kills: p.kills, deaths: p.deaths, assists: p.assists,
      hs: p.headshots, acc: p.shots ? Math.round((p.hits / p.shots) * 100) : 0, ping: p.ping, money: p.money,
    }));
    const key = JSON.stringify(rows);
    if (key === this.lastRoster) return;
    this.lastRoster = key;
    for (const m of this.members.values()) {
      this.send(m.conn, { t: 'roster', r: rows.map((r) => (r.team === m.player.team || m.player.spec ? r : { ...r, money: -1 })) });
    }
  }

  private snapshotFor(me: SimPlayer): Uint8Array<ArrayBuffer> {
    const sim = this.sim, players: NetPlayer[] = [];
    for (const p of sim.players) {
      if (p === me || p.spec) continue;
      const m = p.move;
      players.push({
        id: p.id, flags: this.flags(p), spawnId: p.spawnId, weapon: p.armory.slots[p.armory.active]!.id,
        // Enemy health is not the client's business.
        health: p.team === me.team || me.spec ? p.health : p.alive ? 100 : 0,
        x: m.pos.x, y: m.pos.y, z: m.pos.z, yaw: p.yaw, pitch: p.pitch, vx: m.vel.x, vz: m.vel.z,
      });
    }
    return encodeSnapshot(this.writer, {
      tick: sim.tick, time: sim.time, ack: me.alive && me.queue.length ? me.cmd.seq : me.lastSeq,
      self: {
        id: me.id, flags: this.flags(me), spawnId: me.spawnId, health: me.health, armor: me.armor, money: me.money, yaw: me.yaw,
        actionStart: me.actionStart, blindUntil: me.blindUntil, respawnAt: me.respawnAt, move: me.move, armory: me.armory,
      },
      players, projectiles: sim.projectiles.map((g) => ({ id: g.id, kind: g.kind, x: g.pos.x, y: g.pos.y, z: g.pos.z })),
    });
  }

  private flags(p: SimPlayer): number {
    return (p.alive ? PF.ALIVE : 0) | (p.move.ducked || p.move.inDuck ? PF.DUCKED : 0) | (p.move.onGround ? PF.GROUND : 0) | (p.action ? PF.BUSY : 0) |
      (p.protectedUntil > this.sim.time ? PF.PROTECTED : 0) | (p.armory.reloadEnd > 0 ? PF.RELOAD : 0) | (p.kit ? PF.KIT : 0) | (p.helmet ? PF.HELMET : 0);
  }
}

/** Drop what the client already predicted, and hide damage numbers from bystanders. */
function filterEvent(e: GameEvent, me: number): GameEvent | null {
  switch (e.type) {
    case 'shot': case 'impact': return e.shooter === me ? null : e;
    case 'melee': case 'reload': case 'throw': return e.player === me ? null : e;
    case 'damage': return e.attacker === me || e.victim === me ? e : { ...e, amount: 0 };
    default: return e;
  }
}

const round = (_k: string, v: unknown) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v);

export function cleanText(s: unknown, max: number): string {
  // Strip control and bidi-override characters; the client renders text, never HTML.
  return typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max) : '';
}
