import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { getMap, MAPS } from '@sandline/shared/map/index.ts';
import { encode } from '../src/render/bc.ts';
import { buildDecor } from '../src/render/decor.ts';
import { filter, Lightmap, unfilter } from '../src/render/lightmap.ts';
import { buildMapEntity } from '../src/render/map-mesh.ts';
import { Governor } from '../src/perf/governor.ts';
import { PerfReport } from '../src/perf/perf-report.ts';
import { isBuiltIn } from '../src/render/device.ts';

for (const { id } of MAPS) test(`${id}: the baked light belongs to the current map (if not: npm run bake)`, () => {
  const map = getMap(id), light = new Lightmap(map.sunDir), none = null as never;
  buildMapEntity(none, map, () => 128, light);
  buildDecor(none, map, () => 128, light);
  light.pack();
  const file = gunzipSync(readFileSync(new URL(`../public/assets/light/${map.name}.lm`, import.meta.url)));
  assert.deepEqual([file.readUInt32LE(0), file.readUInt32LE(4), file.readUInt32LE(8)], [light.key(), light.width, light.height]);
  assert.equal(file.length, 12 + light.width * light.height * 4);
});

test('lightmap channels survive packing', () => {
  const px = Uint8Array.from({ length: 8 * 4 * 4 }, (_, i) => (i * 73) & 255);
  assert.deepEqual(unfilter(filter(px, 8, 32), 8, 32), px);
});

test('block compression keeps a flat colour and orders its end points', () => {
  const px = new Uint8Array(64).map((_, i) => [200, 120, 40, 255][i % 4]), out = encode(px, 4, 4, false), c = out[0] | (out[1] << 8);
  assert.equal(out.length, 8);
  assert.ok(Math.abs(((c >> 11) * 255) / 31 - 200) < 9 && Math.abs((((c >> 5) & 63) * 255) / 63 - 120) < 5);
  const two = encode(new Uint8Array(64).map((_, i) => (i % 8 < 4 ? 20 : 230)), 4, 4, false);
  assert.ok((two[0] | (two[1] << 8)) > (two[2] | (two[3] << 8)), 'four-colour mode');
});

test('resolution drops only for a slow graphics card', () => {
  const run = (ms: (s: number) => number, cpu: number) => { const a = new Governor(() => {}); for (let t = 0; t < 40000; t += ms(a.scale)) a.frame(t, cpu); return a.scale; };
  assert.equal(run(() => 16.7, 4), 1);
  assert.ok(run((s) => 30 * s * s, 5) < 0.9);
  assert.equal(run(() => 33.3, 4), 1, 'a 30 Hz screen');
  assert.equal(run(() => 30, 25), 1, 'slow scripts');
});

test('the governor gets back to the pace of the screen and stays there', () => {
  // A screen shows a picture only at its own beat: work of 17 ms at 60 Hz means waiting for the next one.
  const play = (hz: number, work: (g: Governor, t: number) => [gpu: number, cpu: number], seconds = 60) => {
    const g = new Governor(() => {}), beat = 1000 / hz;
    g.reset(1, 0, beat);
    let late = 0;
    for (let t = 0; t < seconds * 1000;) { const [gpu, cpu] = work(g, t), ms = Math.ceil(Math.max(gpu, cpu) / beat - 1e-6) * beat; t += ms; g.frame(t, cpu); if (t > 8000 && ms > beat * 1.4) late++; }
    return { g, late };
  };
  const slow = play(60, (g) => [26 * g.scale ** 2, 4]);
  assert.ok(slow.late < 40 && slow.g.scale > 0.6 && slow.g.scale < 0.82, `slow card: ${slow.late} late, ${slow.g.scale}`);
  const fast = play(144, (g) => [10 * g.scale ** 2, 2]);
  assert.ok(fast.g.scale < 0.86, `144 Hz: ${fast.g.scale}`);
  const scripts = play(60, (g) => [5, 20 - 5 * g.detail]);
  assert.ok(scripts.g.detail >= 1 && scripts.g.scale === 1 && scripts.late < 60, `slow scripts: ${scripts.late}`);
  // Work outside the page's own scripts that has nothing to do with pixels, as Direct3D has on Windows.
  const draws = play(60, (g, t) => [20 - 5 * g.detail + (t % 100 < 17 ? 1 : 0), 4]);
  assert.ok(draws.g.detail >= 1 && draws.late < 120, `slow drawing: ${draws.late} late, detail ${draws.g.detail}`);
  const hitch = play(60, (_, t) => [t % 5000 < 17 ? 30 : 6, 3]);
  assert.ok(hitch.g.scale === 1 && hitch.g.detail === 0, 'one late frame now and then changes nothing');
  const fight = play(60, (g, t) => [(t > 10000 && t < 15000 ? 24 : 9) * g.scale ** 2, 4], 90);
  assert.ok(fight.g.scale > 0.95, `back to sharp after a fight: ${fight.g.scale}`);
});

test('the performance line counts late frames and leaves out breaks', () => {
  const lines: string[] = [], r = new PerfReport((t) => lines.push(t));
  let t = 0;
  for (let i = 0; i < 800; i++) { t += i === 300 ? 60_000 : i % 100 === 50 ? 100 : 20; r.frame(t, 5, () => 'about'); }
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^48 fps, usual 20 ms, p99 (20|100), worst 100, late (1\.\d|0\.9)%, script 5\.0 ms \| about$/);
});

test('graphics cards built into the processor are told from real ones', () => {
  const D = (n: string) => `ANGLE (X, ${n} (0x00001234) Direct3D11 vs_5_0 ps_5_0, D3D11)`;
  for (const n of ['Intel(R) UHD Graphics 620', 'Intel(R) HD Graphics 4000', 'Intel(R) Iris(R) Xe Graphics', 'AMD Radeon(TM) Graphics', 'AMD Radeon(TM) Vega 8 Graphics']) assert.ok(isBuiltIn(D(n)), n);
  for (const n of ['NVIDIA GeForce GTX 1650', 'AMD Radeon RX 6600', 'Radeon RX Vega 64', 'Intel(R) Arc(TM) A750 Graphics']) assert.ok(!isBuiltIn(D(n)), n);
  assert.ok(!isBuiltIn('ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)'));
});
