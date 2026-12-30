import * as pc from 'playcanvas';

/** Lowest share of the resolution per side, and how much decoration there is: 0 all, 2 least. */
const MIN_SCALE = 0.5, MAX_DETAIL = 2;
const WINDOW = 500, SETTLE = 200;

/**
 * Holds the frame rate of the screen. It counts frames that come too late and, when there are several, takes something
 * away: pixels when the graphics card is the slow part, decoration when it is the processor. What does not help is put
 * back. Later, in a quiet moment, it carefully tries to give things back.
 */
export class Governor {
  scale = 1;
  detail = 0;
  /** Time between two pictures of the screen, ms. */
  private period = 1000 / 60;
  private readonly apply: () => void;
  private last = -1;
  private from = -1;
  private readonly times: number[] = [];
  private busy = 0;
  private wait = 0;
  /** The change on trial: how it was before, and how slow. */
  private trial: { scale: number; detail: number; ms: number } | null = null;
  private readonly blocked = { scale: 0, detail: 0 };
  private goodSince = -1;
  /** Frames over a quarter of a second since the last half second that could be measured. */
  private gaps = 0;
  private raised: { scale: number; detail: number; at: number } | null = null;
  private patience = 20000;

  constructor(apply: () => void) { this.apply = apply; }

  /** Start over from what the measurement at start-up found. */
  reset(scale = 1, detail = 0, period = 1000 / 60): void {
    this.scale = scale; this.detail = detail;
    this.period = period; this.patience = 20000;
    this.trial = this.raised = null;
    this.blocked.scale = this.blocked.detail = 0;
    this.pause();
    this.apply();
  }

  /** Forget the running measurement, after a menu, a hidden tab or a loading screen. */
  private pause(): void { this.last = this.from = this.goodSince = -1; this.times.length = 0; this.busy = 0; }

  /** `cpu`: script time of the last frame in ms. `calm`: nothing is lost if a frame takes longer now. */
  frame(now: number, cpu: number, calm = true): void {
    if (this.last < 0) { this.pause(); this.last = this.from = now; this.wait = now + SETTLE; return; }
    const ms = now - this.last;
    if (ms > 250) {
      // Once is a break or an accident. Several without a good moment in between: this is how slow the computer is.
      const stuck = ms < 1500 && ++this.gaps >= 3;
      this.pause();
      this.last = this.from = now;
      this.wait = now + SETTLE;
      if (stuck) { this.gaps = 0; this.trial = null; this.lower(now, ms, cpu); this.trial = null; }
      return;
    }
    this.last = now;
    // Changing the resolution costs a moment itself: do not count that.
    if (now < this.wait) { this.from = now; return; }
    this.times.push(ms);
    this.busy += cpu;
    if (now - this.from < WINDOW || this.times.length < 12) return;
    const t = this.times.sort((a, b) => a - b), n = t.length, mean = (now - this.from) / n, script = this.busy / n, mid = t[n >> 1];
    this.period = Math.min(this.period, mid);
    this.gaps = 0;
    // One late frame can happen to anyone; two or more in half a second are a pattern.
    const late = t.filter((v) => v > this.period * 1.4).length, bad = late >= 2 && late / n > 0.06 || mean > this.period * 1.12;
    this.from = now;
    this.times.length = 0;
    this.busy = 0;

    if (this.trial) {
      const was = this.trial, lever = was.detail === this.detail ? 'scale' : 'detail';
      this.trial = null;
      if (bad && mean > was.ms * 0.95) {
        this.scale = was.scale; this.detail = was.detail;
        this.blocked[lever] = now + 60000;
        // Even with half the pixels every frame takes as long as before: that is the pace of this screen.
        if (lever === 'scale' && t[n - 1] < mid * 1.15 && script < mid * 0.5) this.period = mid;
        this.set(now);
        return;
      }
    }
    if (bad) { this.goodSince = -1; this.lower(now, mean, script); } else this.maybeRaise(now, calm);
  }

  private lower(now: number, mean: number, script: number): void {
    if (this.raised && now - this.raised.at < 10000) {
      // The last thing given back was too much: undo that, and wait longer next time.
      this.scale = this.raised.scale; this.detail = this.raised.detail;
      this.raised = null;
      this.patience = Math.min(300000, this.patience * 2);
      this.set(now);
      return;
    }
    const before = { scale: this.scale, detail: this.detail, ms: mean }, scripts = script > this.period * 0.55;
    const lessDetail = this.detail < MAX_DETAIL && now > this.blocked.detail, fewerPixels = !(script > mean * 0.6) && this.scale > MIN_SCALE && now > this.blocked.scale;
    // When fewer pixels do not help, or there are none left to take, what is drawn has to give way.
    if (lessDetail && (scripts || !fewerPixels)) this.detail++;
    else if (fewerPixels) {
      // The further behind, the bigger the step, so that the first one already tells.
      const k = Math.sqrt(Math.max(0.5, Math.min(0.86, this.period / mean)));
      this.scale = Math.max(MIN_SCALE, Math.round(this.scale * k * 50) / 50);
    } else return;
    this.trial = before;
    this.set(now);
  }

  private maybeRaise(now: number, calm: boolean): void {
    if (this.goodSince < 0) this.goodSince = now;
    if (!calm || now - this.goodSince < this.patience || (this.scale >= 1 && !this.detail)) return;
    this.raised = { scale: this.scale, detail: this.detail, at: now };
    if (this.scale < 1) this.scale = Math.min(1, this.scale + 0.1); else this.detail--;
    this.goodSince = -1;
    this.set(now);
  }

  private set(now: number): void { this.wait = now + SETTLE; this.apply(); }
}

/** A way to draw the game, and the least share of the pixels per side that it is still worth having for. */
export interface Look { lite: 0 | 1 | 2; samples: number; least: number }

/** The best look that this computer can draw within `budget` ms, and with how many of its pixels. `looks`: best first. */
export async function chooseLook(looks: Look[], budget: number, measure: (look: Look, scale: number) => Promise<number>): Promise<{ look: Look; scale: number }> {
  let better: Look | null = null;
  // A card that was asleep or still busy is slow in its first tests and gets faster with each. So before settling for less,
  // ask once more for the look before it, and take that when it is quick enough now or costs hardly more.
  const settle = async (look: Look, scale: number, ms: number) => {
    if (better && scale === 1 && await measure(better, 1) <= Math.max(budget, ms * 1.15)) return { look: better, scale: 1 };
    return { look, scale };
  };
  for (const look of looks) {
    let whole = await measure(look, 1);
    if (whole <= budget) return settle(look, 1, whole);
    // Far too slow for this look with any number of its pixels, and times that long say little about what a pixel costs.
    if (whole > budget * 4) { better = null; continue; }
    // With half the width and height a quarter of the pixels is left. What does not get faster with that is the work of
    // the processor, or another program that keeps the computer busy: a blurry picture would not help against it.
    let part = await measure(look, 0.5);
    // Fewer pixels cannot take longer: something else held the computer up. Believe the better of two tries.
    if (part > whole * 1.15) { part = Math.min(part, await measure(look, 0.5)); whole = Math.min(whole, await measure(look, 1)); }
    if (whole <= budget) return settle(look, 1, whole);
    if (part > whole * 1.15) { better = look; continue; }
    const pixels = Math.max(0.01, (whole - part) * 4 / 3), room = Math.max(budget * 0.4, budget - (whole - pixels));
    const scale = Math.min(1, Math.floor(Math.sqrt(room / pixels) * 20) / 20);
    if (scale >= look.least) return settle(look, scale, whole);
    better = look;
  }
  const look = looks[looks.length - 1];
  return { look, scale: look.least };
}

/**
 * The pace of the screen in ms: how often the browser asks for a picture while none is drawn. Never slower than 60 Hz: a
 * weak computer is behind even then, and taking that for the pace of its screen would make 30 pictures a second look
 * fine. A screen that really is slower shows in play, when fewer pixels change nothing.
 */
export async function measureScreen(app: pc.AppBase): Promise<number> {
  const draws = app.autoRender, t: number[] = [];
  app.autoRender = false;
  try {
    let at = 0;
    // A hidden tab gets no calls at all: give up after a moment.
    await Promise.race([new Promise((r) => setTimeout(r, 700)), (async () => {
      for (let i = 0; i < 24; i++) { const now = await new Promise<number>((r) => requestAnimationFrame(r)); if (at) t.push(now - at); at = now; }
    })()]);
  } finally { app.autoRender = draws; }
  if (t.length < 8) return 1000 / 60;
  return Math.max(1000 / 500, Math.min(1000 / 60, t.sort((a, b) => a - b)[t.length >> 1]));
}

/** Wait until everything that was drawn is really done. */
async function finish(app: pc.AppBase): Promise<void> {
  const device = app.graphicsDevice, gpu = (device as unknown as { wgpu?: { queue: { onSubmittedWorkDone(): Promise<void> } } }).wgpu, gl = (device as unknown as { gl?: WebGL2RenderingContext }).gl;
  if (gpu) await gpu.queue.onSubmittedWorkDone();
  else if (gl) {
    // Reading a pixel back makes the browser wait until everything is drawn. It has to come from the canvas: with smooth
    // edges the engine draws into a buffer of its own, reading that one is an error, and an error does not wait.
    const was = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, was);
  }
}

/** Draw until the pictures stop getting faster: a graphics card that did little for a while needs up to a second to wake up. */
export async function wakeUp(app: pc.AppBase): Promise<void> {
  const from = performance.now();
  for (let best = Infinity, calm = 0; calm < 2 && performance.now() - from < 1200;) {
    const at = performance.now();
    let i = 0;
    do { app.render(); await finish(app); } while (++i < 8 && performance.now() - at < 150);
    const ms = (performance.now() - at) / i;
    calm = ms > best * 0.93 ? calm + 1 : 0;
    best = Math.min(best, ms);
  }
}

/** Milliseconds the machine needs for one picture of what the camera sees now, drawn as fast as it can. */
export async function measureFrame(app: pc.AppBase): Promise<number> {
  app.render();
  await finish(app);
  let best = Infinity;
  const from = performance.now();
  // The fastest of a few rounds: anything else the computer does only ever adds time.
  for (let round = 0; round < 5 && (round < (best > 60 ? 1 : 2) || performance.now() - from < 250); round++) {
    // Slow pictures need no average, and the loading screen should not wait for it.
    const at = performance.now(), n = best > 30 && round ? 1 : 4;
    // One at a time: a picture that is drawn over at once may never be drawn at all.
    let i = 0;
    do { app.render(); await finish(app); } while (++i < n && performance.now() - at < 120);
    best = Math.min(best, (performance.now() - at) / i);
  }
  return best;
}
