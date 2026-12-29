import type * as pc from 'playcanvas';

const WINDOW = 240;

/**
 * Collects real per-frame measurements. Nothing here is estimated:
 * frame times come from rAF timestamps, CPU/GPU from PlayCanvas stats
 * (GPU only when the device exposes timer queries), heap from
 * performance.memory (Chromium only).
 */
export class PerfMonitor {
  private readonly frames = new Float32Array(WINDOW);
  private readonly cpu = new Float32Array(WINDOW);
  private n = 0;
  private last = -1;
  simMs = 0;
  simTicks = 0;
  private simTicksWindowStart = 0;
  private simTickRate = 0;
  private windowStart = 0;
  private framesInWindow = 0;
  private fps = 0;

  private readonly app: pc.AppBase;

  constructor(app: pc.AppBase) {
    this.app = app;
  }

  /** Timer queries cost frame time themselves, most of all in WebGL on Windows: only while someone reads them. */
  setGpuTimer(on: boolean): void {
    const prof = this.app.graphicsDevice.gpuProfiler;
    if (prof) prof.enabled = on;
  }

  /** Call at the start of each frame. */
  beginFrame(now: number, cpuMsLastFrame: number): void {
    if (this.last >= 0) {
      const i = this.n % WINDOW;
      this.frames[i] = now - this.last;
      this.cpu[i] = cpuMsLastFrame;
      this.n++;
    }
    this.last = now;
    this.framesInWindow++;
    if (now - this.windowStart >= 1000) {
      const secs = (now - this.windowStart) / 1000;
      this.fps = this.framesInWindow / secs;
      this.simTickRate = (this.simTicks - this.simTicksWindowStart) / secs;
      this.simTicksWindowStart = this.simTicks;
      this.framesInWindow = 0;
      this.windowStart = now;
    }
  }

  snapshot() {
    const count = Math.min(this.n, WINDOW);
    const sorted = Array.from(this.frames.subarray(0, count)).sort((a, b) => a - b);
    let sum = 0;
    for (const v of sorted) sum += v;
    let cpuSum = 0;
    for (let i = 0; i < count; i++) cpuSum += this.cpu[i];
    const stats = this.app.stats;
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return {
      fps: this.fps,
      frameAvg: count ? sum / count : 0,
      frameP99: count ? sorted[Math.min(count - 1, Math.floor(count * 0.99))] : 0,
      frameMax: count ? sorted[count - 1] : 0,
      cpuAvg: count ? cpuSum / count : 0,
      engineUpdate: stats.cpuUpdateTime,
      engineRender: stats.cpuRenderTime,
      gpu: stats.gpuFrameTime,
      drawCalls: stats.drawCallCount,
      vramMB: stats.vramTotalBytes / 1048576,
      heapMB: mem ? mem.usedJSHeapSize / 1048576 : undefined,
      simTickRate: this.simTickRate,
      simMs: this.simMs,
    };
  }
}
