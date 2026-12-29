import type { LobbyServerMsg, OpenMatch } from '@sandline/shared/net/lobby.ts';

/** Port of `npm run host`, used when an address is typed without one. */
export const GAME_PORT = 5290;
const KEY = 'sandline.servers';
const MAX_SAVED = 30;

/** What a player typed: a match on this server, or another server, perhaps with a match on it. */
export type Target = { code: string } | { origin: string; host: string; room: string };

/**
 * Reads "ABCDE", "192.168.1.20", "192.168.1.20:5290", "play.example.com" or a whole invite link.
 * Null when it is none of those.
 */
export function parseTarget(text: string): Target | null {
  const t = text.trim();
  if (/^[a-z0-9]{5}$/i.test(t)) return { code: t.toUpperCase() };
  const m = /^(?:(https?):\/\/)?(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?(?:[/?#].*)?$/i.exec(t);
  if (!m) return null;
  const [, scheme, name, port] = m, v4 = /^\d+(\.\d+){3}$/.test(name), lan = v4 || name.startsWith('[') || /^localhost$|\.local$/i.test(name);
  // Digits and dots that are no address, and single words, are typing mistakes.
  if (!lan && (/^[\d.]+$/.test(name) || (!name.includes('.') && !port))) return null;
  const http = scheme ? scheme.toLowerCase() : lan || port ? 'http' : 'https';
  try {
    const u = new URL(`${http}://${name}${port ? `:${port}` : lan && !scheme ? `:${GAME_PORT}` : ''}`), room = /[?&]room=([a-z0-9]{5})(?:[&#]|$)/i.exec(t)?.[1] ?? '';
    return { origin: u.origin, host: u.host, room: room.toUpperCase() };
  } catch { return null; }
}

export interface ServerStatus { matches: OpenMatch[]; /** Milliseconds there and back. */ ping: number }

/** Asks a server what is played there. Null when no game server answers. */
export function queryServer(origin: string, wait = 4000): Promise<ServerStatus | null> {
  return new Promise((resolve) => {
    let ws: WebSocket;
    try { ws = new WebSocket(`${origin.replace(/^http/, 'ws')}/lobby`); } catch { resolve(null); return; }
    const from = performance.now();
    let ping = 0;
    const done = (r: ServerStatus | null) => { clearTimeout(timer); ws.onclose = null; ws.close(); resolve(r); };
    const timer = setTimeout(() => done(null), wait);
    // Opening takes two trips: one for the connection, one for the greeting.
    ws.onopen = () => { ping = Math.round((performance.now() - from) / 2); };
    ws.onclose = () => done(null);
    ws.onmessage = (e) => {
      try {
        const m = JSON.parse(String(e.data)) as LobbyServerMsg;
        if (m.t === 'matches' && Array.isArray(m.list)) done({ matches: m.list, ping });
      } catch { done(null); }
    };
  });
}

/** A page opened over https may not talk to a plain http server, so it cannot look before it goes there. */
export const canAsk = (origin: string): boolean => location.protocol !== 'https:' || origin.startsWith('https:');

/** Saved servers, as origins, in the order they were added. */
export function savedServers(): string[] {
  try {
    const l: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(l) ? l.filter((o): o is string => typeof o === 'string' && /^https?:\/\/[^/]+$/.test(o)).slice(0, MAX_SAVED) : [];
  } catch { return []; }
}
export function saveServer(origin: string, keep: boolean): void {
  const l = savedServers().filter((o) => o !== origin);
  try { localStorage.setItem(KEY, JSON.stringify(keep ? [...l, origin].slice(-MAX_SAVED) : l)); } catch { /* not kept */ }
}
