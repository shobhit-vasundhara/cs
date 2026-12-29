import type { PerfMonitor } from '../perf/perf-monitor.ts';

const REFRESH_MS = 250;

/** Developer overlay (F3). Text-only, refreshed at 4 Hz to keep layout cost negligible. */
export class PerfPanel {
  private lastPaint = 0;
  visible = true;
  private readonly el: HTMLElement;
  private readonly monitor: PerfMonitor;
  private readonly header: string;

  constructor(el: HTMLElement, monitor: PerfMonitor, deviceType: string, renderer: string) {
    this.el = el;
    this.monitor = monitor;
    this.header = `${deviceType.toUpperCase()}  ${renderer}`.slice(0, 72);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.el.classList.toggle('hidden', !v);
  }

  update(now: number, extra: () => string): void {
    if (!this.visible || now - this.lastPaint < REFRESH_MS) return;
    this.lastPaint = now;
    const s = this.monitor.snapshot();
    const f = (v: number | undefined, d = 2) => (v === undefined ? 'n/a' : v.toFixed(d));
    this.el.textContent =
      `${this.header}\n` +
      `fps ${f(s.fps, 0)}   frame avg ${f(s.frameAvg)} p99 ${f(s.frameP99)} max ${f(s.frameMax)} ms\n` +
      `cpu frame ${f(s.cpuAvg)} ms (engine upd ${f(s.engineUpdate)} / rnd ${f(s.engineRender)}, sim ${f(s.simMs, 3)})\n` +
      `gpu ${f(s.gpu)} ms   draws ${s.drawCalls}   vram ${f(s.vramMB, 1)} MB   heap ${f(s.heapMB, 1)} MB\n` +
      `sim ${f(s.simTickRate, 1)} Hz\n` +
      extra();
  }
}
