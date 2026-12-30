/** Longest line, and how many wait while there is no connection. The server takes 40 lines a minute from one page. */
const LINE = 600, WAITING = 60, EVERY = 1800, FREEZES = 5;

/**
 * What happens on this computer, for the log of the server: what kind of computer it is, how long everything took, what
 * went wrong. Whoever hosts a match can see from it why the game is slow or fails on a computer they cannot get at.
 */
export class GameLog {
  private readonly waiting: string[] = [];
  private readonly seen = new Map<string, number>();
  private readonly send: (line: string) => boolean;
  private readonly clock: () => number;
  private lastSent = -Infinity;

  /** `send` returns false while there is no connection. */
  constructor(send: (line: string) => boolean, clock: () => number = () => performance.now()) { this.send = send; this.clock = clock; }

  /** `urgent`: the page may be gone in a moment. Of a line that keeps coming, only the 1st, 10th, 100th and so on are kept. */
  add(kind: string, text: string, urgent = false): void {
    const line = `${kind}: ${text}`.replace(/\s+/g, ' ').slice(0, LINE - 40), n = (this.seen.get(line) ?? 0) + 1;
    if (this.seen.size > 500) this.seen.clear();
    this.seen.set(line, n);
    if (!Number.isInteger(Math.log10(n))) return;
    const whole = `+${Math.round(this.clock() / 1000)}s ${line}${n > 1 ? ` (${n} times)` : ''}`;
    if (urgent && this.send(whole)) return;
    this.waiting.push(whole);
    if (this.waiting.length > WAITING) this.waiting.shift();
  }

  /** Call often. Sends one line at a time, slowly enough for the server. */
  flush(): void {
    const now = this.clock();
    if (!this.waiting.length || now - this.lastSent < EVERY || !this.send(this.waiting[0])) return;
    this.lastSent = now;
    this.waiting.shift();
  }
}

/** A frame that took long, as Chrome and Edge describe it. */
interface LongFrame extends PerformanceEntry { blockingDuration: number; scripts: { duration: number; invoker: string; sourceURL: string; sourceFunctionName: string; sourceCharPosition: number }[] }

/** Finds out what held the picture up when the game stands still for a moment. */
export class FreezeWatch {
  private readonly frames: LongFrame[] = [];
  private readonly times: number[] = [];
  private readonly log: GameLog;

  constructor(log: GameLog) {
    this.log = log;
    try {
      new PerformanceObserver((l) => {
        this.frames.push(...(l.getEntries() as LongFrame[]));
        if (this.frames.length > 20) this.frames.splice(0, this.frames.length - 20);
      }).observe({ type: 'long-animation-frame', buffered: false } as PerformanceObserverInit);
    } catch { /* only Chrome and Edge know it */ }
  }

  /** The picture stood still for the `ms` before `now`; the game's own script took `cpu` of that. */
  froze(now: number, ms: number, cpu: number, about: string): void {
    while (this.times.length && now - this.times[0] > 60_000) this.times.shift();
    if (this.times.length >= FREEZES) return;
    this.times.push(now);
    // The browser reports the frame shortly after it.
    setTimeout(() => {
      const f = this.frames.filter((e) => e.startTime < now && e.startTime + e.duration > now - ms).sort((a, b) => b.duration - a.duration)[0];
      const s = f && [...f.scripts].sort((a, b) => b.duration - a.duration)[0];
      const why = s ? `longest script ${Math.round(s.duration)} ms, ${s.invoker.slice(0, 60)} ${s.sourceFunctionName} ${s.sourceURL.split('/').pop()?.split('?')[0]}:${s.sourceCharPosition}`
        : f ? 'the browser itself was busy' : 'no script ran: the graphics card, its driver or another program';
      this.log.add('freeze', `${Math.round(ms)} ms, game script ${Math.round(cpu)} ms, ${why} | ${about}`);
    }, 400);
  }
}

const KEY = 'sandline.alive';
/** Remembers in the tab that a page is open. Returns what the page before this one noted, if it never got to say goodbye. */
export function watchCrash(): { before: string; note(text: string): void } {
  let before = '';
  const put = (v: string | null) => { try { if (v === null) sessionStorage.removeItem(KEY); else sessionStorage.setItem(KEY, v); } catch { /* not kept */ } };
  try { before = sessionStorage.getItem(KEY) ?? ''; } catch { /* not kept */ }
  put('while loading');
  addEventListener('pagehide', () => put(null));
  return { before, note: put };
}

/** Errors that nobody caught, and those the engine and the game print. */
export function watchErrors(log: GameLog): void {
  const text = (v: unknown): string => (v instanceof Error ? `${v.message} ${(v.stack ?? '').split('\n').slice(0, 4).map((l) => l.trim().replace(/https?:\/\/[^/]+/g, '')).filter((l) => !l.includes(v.message)).join(' < ')}` : typeof v === 'object' ? Object.prototype.toString.call(v) : String(v));
  addEventListener('error', (e) => log.add('error', e.error ? text(e.error) : `${e.message} ${e.filename?.split('/').pop()?.split('?')[0]}:${e.lineno}:${e.colno}`));
  addEventListener('unhandledrejection', (e) => log.add('error', text(e.reason)));
  for (const kind of ['error', 'warn'] as const) {
    const print = console[kind].bind(console);
    console[kind] = (...a: unknown[]) => { print(...a); try { log.add(kind === 'error' ? 'error' : 'warning', a.map(text).join(' ').slice(0, 400)); } catch { /* never in the way of the game */ } };
  }
}
