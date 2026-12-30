const FIRST = 15_000, EVERY = 60_000, LONGEST = 250, FROZEN = 150;

/**
 * Sums up how the game runs on this computer, now and then, for the log of the server. The person who hosts a match sees
 * there which player has trouble and why: the graphics card, the processor, the resolution or the connection.
 */
export class PerfReport {
  /** Frames by their length in whole milliseconds. */
  private readonly count = new Uint32Array(LONGEST + 1);
  private frames = 0;
  private time = 0;
  private cpu = 0;
  private worst = 0;
  private last = -1;
  private due = FIRST;
  /** Time between two reports. */
  period = EVERY;
  private readonly send: (text: string) => void;

  /** The picture stood still, up to several seconds: how long, and how much of it was the game's own script. */
  onFreeze: ((now: number, ms: number, cpu: number) => void) | null = null;

  /** Far too slow, and not because of the game's own script. */
  onSlow: (() => void) | null = null;

  constructor(send: (text: string) => void) { this.send = send; }

  /** Call for every frame of play. `about` describes the computer and the settings. */
  frame(now: number, cpu: number, about: () => string): void {
    const first = this.last < 0, ms = now - this.last;
    this.last = now;
    if (first) return;
    if (ms > FROZEN) this.onFreeze?.(now, ms, cpu);
    // One of these would hide how the rest of the minute was.
    if (ms > 1000) return;
    this.count[Math.min(LONGEST, Math.round(ms))]++;
    this.frames++; this.time += ms; this.cpu += cpu; this.worst = Math.max(this.worst, ms);
    if (this.time >= this.due) this.tell(about());
  }

  /** The game is not in play, or not visible: the time until the next frame says nothing. */
  pause(): void { this.last = -1; }

  /** Report what there is so far and start over. */
  tell(about: string): void {
    if (this.frames < 30) return;
    const usual = this.at(0.5);
    let late = 0;
    for (let i = Math.ceil(usual * 1.5); i <= LONGEST; i++) late += this.count[i];
    this.send(`${(this.frames / this.time * 1000).toFixed(0)} fps, usual ${usual} ms, p99 ${this.at(0.99)}, worst ${this.worst.toFixed(0)}, late ${(late / this.frames * 100).toFixed(1)}%, script ${(this.cpu / this.frames).toFixed(1)} ms | ${about}`);
    if (this.time / this.frames > 40 && this.cpu < this.time * 0.35) this.onSlow?.();
    this.count.fill(0);
    this.frames = this.time = this.cpu = this.worst = 0;
    this.due = this.period;
  }

  private at(share: number): number {
    let n = 0;
    for (let i = 0; i <= LONGEST; i++) if ((n += this.count[i]) >= this.frames * share) return i;
    return LONGEST;
  }
}
