import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameLog } from '../src/perf/game-log.ts';
import { PerfReport } from '../src/perf/perf-report.ts';

test('log: lines wait for the connection, go out slowly, and a repeated one does not flood the server', () => {
  let now = 0, online = false;
  const got: string[] = [], log = new GameLog((l) => { if (online) got.push(l); return online; }, () => now);
  log.add('system', 'Windows 11,\n 8 threads');
  for (let i = 0; i < 100; i++) log.add('error', 'no texture');
  log.flush();
  assert.equal(got.length, 0);
  online = true;
  for (; now < 10_000; now += 500) log.flush();
  assert.deepEqual(got, ['+0s system: Windows 11, 8 threads', '+0s error: no texture', '+0s error: no texture (10 times)', '+0s error: no texture (100 times)']);
  log.add('error', 'card lost', true);
  assert.equal(got.at(-1), '+10s error: card lost');
  // At most as many as the server takes, and none longer than it reads.
  got.length = 0;
  for (let i = 0; i < 200; i++) log.add('error', `${i} ${'x'.repeat(900)}`);
  for (const end = now + 60_000; now < end; now += 100) log.flush();
  assert.ok(got.length > 25 && got.length <= 40, String(got.length));
  assert.ok(got.every((l) => l.length <= 600));
});

test('report: a freeze is told at once, a menu in between is none', () => {
  const lines: string[] = [], froze: number[] = [], r = new PerfReport((l) => lines.push(l));
  r.onFreeze = (_, ms) => froze.push(ms);
  let now = 0;
  const play = (n: number, ms: number) => { for (let i = 0; i < n; i++) r.frame(now += ms, 4, () => 'here'); };
  play(400, 16); play(1, 3000); play(100, 16);
  r.pause(); play(1, 5000);
  assert.deepEqual(froze, [3000]);
  play(450, 16);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^6[23] fps, usual 16 ms, p99 16, worst 16, late 0\.0%, script 4\.0 ms \| here$/);
  r.tell('too early');
  play(60, 20); r.tell('now');
  assert.match(lines[1], /^52 fps.*now$/);
});
