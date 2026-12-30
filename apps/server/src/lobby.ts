import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { WebSocket } from 'ws';
import { cleanText, type Room } from '@sandline/shared/net/room.ts';
import { INVITE_SECONDS, type LobbyClientMsg, type LobbyServerMsg, type OpenMatch, type Person } from '@sandline/shared/net/lobby.ts';
import { ipOf, isOwner, lanAddresses } from './address.ts';

const MAX_PEOPLE = 500;
const MAX_PER_IP = 200;
const MAX_LISTED = 100;

interface Member {
  ws: WebSocket; id: number; key: string; name: string; device: string; ip: string; owner: boolean;
  room: Room | null; alive: boolean;
  /** Times of recent chat lines and invites, for rate limits. */
  chats: number[]; invites: number[]; perfs: number[];
  /** Who invited this person, and when. */
  asked: Map<number, number>;
}

/** Everyone with the page open. The game server tells it who is in which match. */
export class Lobby {
  private readonly members = new Map<number, Member>();
  private readonly byKey = new Map<string, Member>();
  private readonly matches: () => OpenMatch[];
  private readonly onPerf: ((line: string) => void) | null;
  private readonly timers: NodeJS.Timeout[];
  private nextId = 1;
  private dirty = false;
  private lastMatches = '';
  /** Codes of matches already announced in the chat, oldest first. */
  private readonly announced = new Set<string>();

  /** `onPerf` gets lines about how the game runs for each player: their computer, frame rates, errors. */
  constructor(matches: () => OpenMatch[], onPerf: ((line: string) => void) | null = null) {
    this.matches = matches;
    this.onPerf = onPerf;
    this.timers = [setInterval(() => this.publish(), 750), setInterval(() => this.heartbeat(), 10_000)];
  }

  close(): void {
    for (const t of this.timers) clearInterval(t);
    for (const m of this.members.values()) m.ws.close(1001, 'Server shutting down');
  }

  connect(ws: WebSocket, req: IncomingMessage): void {
    const ip = ipOf(req);
    if (this.members.size >= MAX_PEOPLE || [...this.members.values()].filter((m) => m.ip === ip).length >= MAX_PER_IP) { ws.close(1008, 'Too many connections'); return; }
    const m: Member = { ws, id: this.nextId++, key: randomUUID(), name: '', device: '', ip, owner: isOwner(req), room: null, alive: true, chats: [], invites: [], perfs: [], asked: new Map() };
    this.members.set(m.id, m);
    this.byKey.set(m.key, m);
    this.send(m, { t: 'you', id: m.id, key: m.key, owner: m.owner, ...(m.owner ? { lan: lanAddresses()[0] } : {}) });
    this.send(m, { t: 'matches', list: this.matches() });
    ws.on('pong', () => { m.alive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => { this.members.delete(m.id); this.byKey.delete(m.key); this.dirty = true; if (m.name) console.log(`[lobby] ${m.name} left (${m.ip})`); });
    ws.on('message', (data, binary) => {
      let msg: LobbyClientMsg;
      try { msg = JSON.parse(binary ? '' : String(data)) as LobbyClientMsg; } catch { return; }
      if (msg && typeof msg === 'object') this.receive(m, msg);
    });
  }

  /** The game socket holding `key` entered a match, or left it with null. */
  setRoom(key: string, room: Room | null): void {
    const m = this.byKey.get(key);
    if (!m) return;
    m.room = room;
    // Whatever they were asked before is answered now, so a later invite is a new one.
    if (room) m.asked.clear();
    this.dirty = true;
  }

  private receive(m: Member, msg: LobbyClientMsg): void {
    if (msg.t === 'hello') {
      const name = cleanText(msg.name, 16) || 'Player', device = cleanText(msg.device, 40);
      if (name === m.name && device === m.device) return;
      console.log(m.name ? `[lobby] ${m.name} is now ${name} (${m.ip})` : `[lobby] ${name} is online (${m.ip}, ${device})`);
      m.name = name; m.device = device;
      this.dirty = true;
      return;
    }
    if (!m.name) return;
    const now = Date.now();
    if (msg.t === 'perf') {
      const text = cleanText(msg.text, 600);
      if (text && allow(m.perfs, now, 40, 60_000)) this.onPerf?.(`${m.name} (${m.device}): ${text}`);
    } else if (msg.t === 'chat') {
      const text = cleanText(msg.text, 160);
      if (!text) return;
      if (!allow(m.chats, now, 5, 10_000)) { this.send(m, { t: 'note', text: 'You are writing too fast.' }); return; }
      for (const o of this.members.values()) this.send(o, { t: 'chat', from: m.name, text });
    } else if (msg.t === 'invite') {
      const to = this.members.get(Number(msg.to)), room = m.room;
      if (!to || !to.name || to === m) { this.send(m, { t: 'note', text: 'That player is no longer online.' }); return; }
      if (!room) { this.send(m, { t: 'note', text: 'Join a match first.' }); return; }
      if (to.room === room) { this.send(m, { t: 'note', text: `${to.name} is already in this match.` }); return; }
      if (room.full) { this.send(m, { t: 'note', text: 'This match is full.' }); return; }
      if (now - (to.asked.get(m.id) ?? 0) < 10_000) { this.send(m, { t: 'note', text: `${to.name} already has your invite.` }); return; }
      if (!allow(m.invites, now, 10, 60_000)) { this.send(m, { t: 'note', text: 'Too many invites. Wait a minute.' }); return; }
      to.asked.set(m.id, now);
      this.send(to, { t: 'invite', id: m.id, from: m.name, code: room.code, mode: room.options.mode });
      this.send(m, { t: 'invited', id: to.id, state: 'sent' });
      this.send(m, { t: 'note', text: `Invite sent to ${to.name}.` });
    } else if (msg.t === 'decline') {
      // Only an answer to a real, recent invite reaches the other player.
      const by = this.members.get(Number(msg.to)), at = m.asked.get(Number(msg.to));
      // It also ends the wait between two invites: a refusal is no reason not to ask again.
      m.asked.delete(Number(msg.to));
      if (!by || !at || now - at >= (INVITE_SECONDS + 5) * 1000) return;
      this.send(by, { t: 'invited', id: m.id, state: 'no' });
      this.send(by, { t: 'note', text: `${m.name} declined your invite. You can invite again.` });
    }
  }

  private publish(): void {
    if (!this.members.size) return;
    const open = this.matches(), matches = JSON.stringify({ t: 'matches', list: open } satisfies LobbyServerMsg);
    if (matches !== this.lastMatches) { this.lastMatches = matches; for (const m of this.members.values()) this.raw(m, matches); }
    for (const match of open) {
      // Once for each match, also when it is empty for a moment.
      if (this.announced.has(match.code)) continue;
      this.announced.add(match.code);
      if (this.announced.size > 500) this.announced.delete(this.announced.values().next().value!);
      for (const m of this.members.values()) if (m.room?.code !== match.code) this.send(m, { t: 'opened', match });
    }
    if (!this.dirty) return;
    this.dirty = false;
    const named = [...this.members.values()].filter((m) => m.name);
    const list = (owner: boolean) => JSON.stringify({
      t: 'people', total: named.length,
      list: named.slice(0, MAX_LISTED).map((m): Person => ({ id: m.id, name: m.name, device: m.device, playing: !!m.room, ...(m.room?.options.open ? { code: m.room.code } : {}), ...(owner ? { ip: m.ip } : {}) })),
    } satisfies LobbyServerMsg);
    const plain = list(false), full = list(true);
    for (const m of this.members.values()) this.raw(m, m.owner ? full : plain);
  }

  private heartbeat(): void {
    for (const m of this.members.values()) {
      if (!m.alive) { m.ws.terminate(); continue; }
      m.alive = false;
      m.ws.ping();
    }
  }

  private send(m: Member, msg: LobbyServerMsg): void { this.raw(m, JSON.stringify(msg)); }
  private raw(m: Member, s: string): void { if (m.ws.readyState === WebSocket.OPEN && m.ws.bufferedAmount < 256 * 1024) m.ws.send(s); }
}

/** Sliding-window rate limit. */
function allow(times: number[], now: number, max: number, windowMs: number): boolean {
  while (times.length && now - times[0] > windowMs) times.shift();
  if (times.length >= max) return false;
  times.push(now);
  return true;
}
