import type { LobbyClientMsg, LobbyServerMsg, OpenMatch, Person } from '@sandline/shared/net/lobby.ts';

/** The page's standing connection to the server: who is online, chat, invites, open matches. Reconnects by itself. */
export class Lobby {
  id = 0;
  key = '';
  owner = false;
  /** The server's address on the local network; known only on the host machine. */
  lan = '';
  online = false;
  total = 0;
  people: Person[] = [];
  matches: OpenMatch[] = [];
  /** How the invites of this page stand. A refusal or no answer for a while allows another one. */
  readonly invites = new Map<number, 'sent' | 'quiet' | 'no'>();
  onChange: (() => void) | null = null;
  onChat: ((from: string, text: string) => void) | null = null;
  onOpened: ((m: OpenMatch) => void) | null = null;
  onInvite: ((m: Extract<LobbyServerMsg, { t: 'invite' }>) => void) | null = null;
  onNote: ((text: string) => void) | null = null;
  private ws: WebSocket | null = null;
  private name = '';
  private wait = 1000;

  /** First call connects; later calls rename. */
  setName(name: string): void {
    if (!name || name === this.name) return;
    this.name = name;
    if (this.ws) this.hello(); else this.connect();
  }

  send(m: LobbyClientMsg): void { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }

  /** Address other people can open. On the host's machine "localhost" is swapped for its network address. */
  get address(): string {
    return this.lan && /^(localhost|127\.|\[::1\])/.test(location.hostname) ? `${this.lan}${location.port ? `:${location.port}` : ''}` : location.host;
  }

  private hello(): void { this.send({ t: 'hello', name: this.name, device: device() }); }

  private connect(): void {
    const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/lobby`);
    ws.onopen = () => { this.wait = 1000; this.online = true; this.hello(); this.onChange?.(); };
    ws.onmessage = (e) => this.receive(JSON.parse(e.data as string) as LobbyServerMsg);
    ws.onclose = () => {
      this.online = false; this.people = []; this.matches = []; this.total = 0; this.key = ''; this.invites.clear();
      this.onChange?.();
      setTimeout(() => this.connect(), this.wait);
      this.wait = Math.min(10_000, this.wait * 1.6);
    };
  }

  private receive(m: LobbyServerMsg): void {
    switch (m.t) {
      case 'you': this.id = m.id; this.key = m.key; this.owner = m.owner; this.lan = m.lan ?? ''; break;
      case 'people':
        this.people = m.list; this.total = m.total;
        for (const id of this.invites.keys()) if (!m.list.some((p) => p.id === id)) this.invites.delete(id);
        break;
      case 'invited':
        this.invites.set(m.id, m.state);
        // The server takes the next one after ten seconds.
        if (m.state === 'sent') setTimeout(() => { if (this.invites.get(m.id) === 'sent') { this.invites.set(m.id, 'quiet'); this.onChange?.(); } }, 10_500);
        break;
      case 'matches': this.matches = m.list; break;
      case 'chat': this.onChat?.(m.from, m.text); return;
      case 'opened': this.onOpened?.(m.match); return;
      case 'invite': this.onInvite?.(m); return;
      case 'note': this.onNote?.(m.text); return;
    }
    this.onChange?.();
  }
}

function device(): string {
  const u = navigator.userAgent;
  const browser = /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'Browser';
  const os = /Android/.test(u) ? 'Android' : /iPhone|iPad/.test(u) ? 'iOS' : /Windows/.test(u) ? 'Windows' : /Mac OS/.test(u) ? 'macOS' : /CrOS/.test(u) ? 'ChromeOS' : /Linux/.test(u) ? 'Linux' : 'Unknown';
  return `${browser} · ${os}`;
}
