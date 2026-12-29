const FIRST = 15_000, EVERY = 60_000, LONGEST = 250;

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
  private readonly send: (text: string) => void;

  constructor(send: (text: string) => void) { this.send = send; }

  /** Call for every frame of play. `about` describes the computer and the settings. */
  frame(now: number, cpu: number, about: () => string): void {
    const ms = now - this.last, fresh = this.last < 0 || ms > 1000;
    this.last = now;
    // A gap of a second is a menu or another tab.
    if (fresh) return;
    this.count[Math.min(LONGEST, Math.round(ms))]++;
    this.frames++; this.time += ms; this.cpu += cpu; this.worst = Math.max(this.worst, ms);
    if (this.time < this.due) return;
    const usual = this.at(0.5);
    let late = 0;
    for (let i = Math.ceil(usual * 1.5); i <= LONGEST; i++) late += this.count[i];
    this.send(`${(this.frames / this.time * 1000).toFixed(0)} fps, usual ${usual} ms, p99 ${this.at(0.99)}, worst ${this.worst.toFixed(0)}, late ${(late / this.frames * 100).toFixed(1)}%, script ${(this.cpu / this.frames).toFixed(1)} ms | ${about()}`);
    this.count.fill(0);
    this.frames = this.time = this.cpu = this.worst = 0;
    this.due = EVERY;
  }

  private at(share: number): number {
    let n = 0;
    for (let i = 0; i <= LONGEST; i++) if ((n += this.count[i]) >= this.frames * share) return i;
    return LONGEST;
  }
}
