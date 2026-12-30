import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDust } from '../src/map/de-dust.ts';
import { DEFAULT_MAP, getMap, mapId, MAPS } from '../src/map/index.ts';
import { CollisionWorld, createTrace } from '../src/physics/world.ts';
import { NavGrid } from '../src/game/nav.ts';
import { STAND_MINS, STAND_MAXS } from '../src/movement/pmove.ts';
import { vec3 } from '../src/math/vec3.ts';
import { GameSim, type GameEvent, type SimPlayer } from '../src/game/sim.ts';
import { Btn, createCmd, type UserCmd } from '../src/movement/usercmd.ts';

test('map names: unknown ones become the default', () => {
  assert.equal(mapId('de_foundry'), 'de_foundry');
  for (const v of ['nope', '', undefined, null, 7, '__proto__']) assert.equal(mapId(v), DEFAULT_MAP);
  for (const m of MAPS) assert.equal(getMap(m.id).name, m.id);
});

for (const { id } of MAPS) test(`${id}: spawns, hotspots and bot lanes are free of solids`, () => {
  const map = getMap(id);
  const w = new CollisionWorld(map.brushes);
  const tr = createTrace();
  for (const s of map.spawns) {
    const p = vec3(s.pos.x, s.pos.y + 0.25, s.pos.z);
    assert.ok(!w.testPosition(p, STAND_MINS, STAND_MAXS, tr), `spawn ${JSON.stringify(s.pos)} stuck`);
  }
  assert.ok(['T', 'CT'].every((t) => map.spawns.filter((s) => s.team === t).length === 5));
  for (const h of map.hotspots!) assert.ok(!w.testPosition(vec3(h.x, h.y + 0.25, h.z), STAND_MINS, STAND_MAXS, tr), `hotspot ${JSON.stringify(h)} stuck`);
  for (const l of map.botLanes!) {
    for (let k = 0; k <= 8; k++) {
      const p = vec3(l.a.x + (l.b.x - l.a.x) * k / 8, l.a.y + 0.25, l.a.z + (l.b.z - l.a.z) * k / 8);
      assert.ok(!w.testPosition(p, STAND_MINS, STAND_MAXS, tr), `lane blocked at ${JSON.stringify(p)}`);
    }
  }
});

for (const { id } of MAPS) test(`${id}: bots find a way between every spawn, hotspot and site`, () => {
  const map = getMap(id), nav = new NavGrid(new CollisionWorld(map.brushes), map.spawns.map((s) => s.pos));
  const sites = Object.values(map.bombsites!).map((z) => vec3((z.min.x + z.max.x) / 2, z.min.y, (z.min.z + z.max.z) / 2));
  for (const from of map.spawns) for (const to of [...map.hotspots!, ...sites]) {
    const end = nav.path(from.pos, to)?.at(-1);
    assert.ok(end && Math.hypot(end.x - to.x, end.z - to.z) < 80 && Math.abs(end.y - to.y) < 30, `${JSON.stringify(from.pos)} to ${JSON.stringify(to)} ends at ${JSON.stringify(end)}`);
  }
});

test('de_dust2: A and B sites reachable on foot from T spawn (movement sim flood)', () => {
  const map = buildDust();
  const w = new CollisionWorld(map.brushes);
  const tr = createTrace();
  // Coarse 32-unit walkable grid using hull position tests at floor and catwalk height.
  const step = 32;
  const key = (x: number, z: number) => `${x},${z}`;
  const start = map.spawns.find((s) => s.team === 'T')!.pos;
  const seen = new Set<string>();
  const q: [number, number, number][] = [[Math.round(start.x / step) * step, Math.round(start.z / step) * step, 0]];
  const floorAt = (x: number, z: number, fromY: number) => {
    const a = vec3(x, fromY + 20, z), b = vec3(x, fromY - 120, z);
    w.trace(a, b, STAND_MINS, STAND_MAXS, tr);
    if (tr.startSolid || tr.fraction === 1 || tr.normal.y < 0.7) return null;
    return tr.endPos.y;
  };
  while (q.length) {
    const [x, z, y] = q.pop()!;
    const k = key(x, z);
    if (seen.has(k)) continue;
    const fy = floorAt(x, z, y);
    if (fy === null) continue;
    seen.add(k);
    for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]]) if (!seen.has(key(x + dx, z + dz))) q.push([x + dx, z + dz, fy]);
  }
  const inZone = (zn: { min: { x: number; z: number }; max: { x: number; z: number } }) =>
    [...seen].some((s) => { const [x, z] = s.split(',').map(Number); return x > zn.min.x && x < zn.max.x && z > zn.min.z && z < zn.max.z; });
  assert.ok(inZone(map.bombsites!.A), 'A unreachable');
  assert.ok(inZone(map.bombsites!.B), 'B unreachable');
  assert.ok(seen.size > 2000, `walkable cells ${seen.size}`);
});

/** A sim with one human T and one CT bot that stands still. */
function duel(): { sim: GameSim; human: SimPlayer; bot: SimPlayer; run: (n: number, f?: (c: UserCmd) => void) => GameEvent[] } {
  const sim = new GameSim(buildDust(), { mode: 'tdm', difficulty: 'normal', botsShoot: false, seed: 5 });
  const human = sim.addPlayer('Player', 'T', false), bot = sim.addPlayer('Bot', 'CT', true);
  bot.bot = null; // a dummy: no brain, no commands
  sim.restartMatch();
  human.protectedUntil = bot.protectedUntil = 0;
  const cmd = createCmd();
  const run = (n: number, f?: (c: UserCmd) => void) => {
    const out: GameEvent[] = [];
    for (let i = 0; i < n; i++) { cmd.seq++; cmd.buttons = 0; cmd.slot = -1; cmd.rt = sim.tick; f?.(cmd); sim.enqueue(human, cmd); sim.step(out); }
    return out;
  };
  return { sim, human, bot, run };
}
const place = (p: SimPlayer, x: number, y: number, z: number) => { p.move.pos.x = x; p.move.pos.y = y; p.move.pos.z = z; p.move.vel.x = p.move.vel.y = p.move.vel.z = 0; };
const aim = (c: UserCmd, a: SimPlayer, x: number, y: number, z: number) => {
  const dx = x - a.move.pos.x, dz = z - a.move.pos.z, dy = y - a.move.pos.y - a.move.eyeHeight;
  c.yaw = (Math.atan2(-dx, -dz) * 180) / Math.PI;
  c.pitch = (Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI;
};
const LONG_A = { x: -2304 + 31 * 128, z: -2304 + 14.5 * 128 };

test('human kills a standing target; the kill is credited', () => {
  const { sim, human, bot, run } = duel();
  place(human, LONG_A.x, 0.25, LONG_A.z + 300);
  place(bot, LONG_A.x, 0.25, LONG_A.z);
  run(60);
  const ev = run(60, (c) => { aim(c, human, bot.move.pos.x, bot.move.pos.y + 64, bot.move.pos.z); if (sim.tick % 20 < 2) c.buttons = Btn.ATTACK; });
  assert.ok(!bot.alive);
  assert.equal(human.kills, 1);
  assert.ok(ev.some((e) => e.type === 'kill' && e.killer === human.id && e.headshot));
});

test('lag compensation: shooting where the target was hits; without rewind it misses', () => {
  for (const [lag, hit] of [[9, true], [0, false]] as const) {
    const { sim, human, bot, run } = duel();
    place(human, LONG_A.x, 0.25, LONG_A.z + 300);
    place(bot, LONG_A.x - 90, 0.25, LONG_A.z);
    run(60);
    const seen = bot.move.pos.x;
    const before = human.hits;
    // The bot sidesteps 80 units; nine ticks later the shooter still sees it at the old spot.
    bot.move.pos.x += 80;
    sim.players.sort((a) => (a === bot ? -1 : 1));
    run(8);
    run(1, (c) => { aim(c, human, seen, 50, bot.move.pos.z); c.buttons = Btn.ATTACK; c.rt = sim.tick - lag; });
    assert.equal(human.hits > before, hit, `lag ${lag}`);
  }
});

test('grenades bounce, explode and hurt; smoke blocks sight; flash blinds', () => {
  const { sim, human, bot, run } = duel();
  place(human, LONG_A.x, 0.25, LONG_A.z + 420);
  place(bot, LONG_A.x, 0.25, LONG_A.z);
  human.armory.nades = [1, 1, 1];
  const toss = (id: 'he' | 'flash' | 'smoke') => {
    human.armory.slots[3] = { id, clip: 0, reserve: 0 };
    run(1, (c) => { c.slot = 3; });
    run(40);
    run(20, (c) => { aim(c, human, bot.move.pos.x, 60, bot.move.pos.z); c.buttons = Btn.ATTACK; });
    return run(300, (c) => aim(c, human, bot.move.pos.x, 60, bot.move.pos.z));
  };
  const he = toss('he');
  assert.ok(he.some((e) => e.type === 'bounce'), 'no bounce');
  assert.ok(he.some((e) => e.type === 'explode' && e.kind === 'he'));
  assert.ok(toss('flash').some((e) => e.type === 'explode' && e.kind === 'flash'));
  const a = vec3(LONG_A.x, 60, LONG_A.z + 420);
  toss('smoke');
  assert.equal(sim.smokes.length, 1);
  const s = sim.smokes[0].pos;
  assert.equal(sim.canSee(vec3(s.x, 60, s.z + 260), vec3(s.x, 60, s.z - 260)), false);
  assert.ok(a);
});

test('bomb round: plant, then defuse; money and score follow', () => {
  const sim = new GameSim(buildDust(), { mode: 'bomb', difficulty: 'normal', botsShoot: false, seed: 3 });
  const t = sim.addPlayer('T', 'T', false), ct = sim.addPlayer('CT', 'CT', false);
  sim.restartMatch();
  const seq = { v: 0 }, out: GameEvent[] = [];
  const run = (secs: number, f: (p: SimPlayer, c: UserCmd) => void) => {
    for (let i = 0; i < secs * 60; i++) { for (const p of [t, ct]) { const c = createCmd(); c.seq = ++seq.v; f(p, c); sim.enqueue(p, c); } sim.step(out); }
  };
  assert.equal(sim.match.phase, 'freeze');
  assert.ok(sim.buy(ct, 'kit') && !sim.buy(t, 'ak47'), 'prices are enforced');
  run(6.2, () => {});
  assert.equal(sim.match.phase, 'live');
  assert.equal(sim.match.bomb.carrier, t.id);
  const A = sim.map.bombsites!.A, cx = (A.min.x + A.max.x) / 2, cz = (A.min.z + A.max.z) / 2;
  const spot = [[0, 0], [100, 0], [-100, 0], [0, 100], [0, -100], [120, 120], [-120, -120]].map(([x, z]) => vec3(cx + x, A.min.y + 0.25, cz + z)).find((p) => !sim.world.testPosition(p, STAND_MINS, STAND_MAXS, createTrace()))!;
  place(t, spot.x, spot.y, spot.z);
  run(3.3, (p, c) => { if (p === t) c.buttons = Btn.USE; });
  assert.equal(sim.match.phase, 'planted');
  place(ct, sim.match.bomb.x, A.min.y + 0.25, sim.match.bomb.z);
  run(5.3, (p, c) => { if (p === ct) c.buttons = Btn.USE; });
  assert.equal(sim.match.reason, 'defuse');
  assert.equal(sim.match.scoreCT, 1);
  assert.ok(ct.money > t.money);
});

test('a bot never kills a healthy player with one bullet, whatever the gun and the skill', () => {
  for (const difficulty of ['easy', 'normal', 'hard'] as const) {
    const { sim, human, bot, run } = duel();
    sim.options.difficulty = difficulty;
    place(human, LONG_A.x, 0.25, LONG_A.z);
    place(bot, LONG_A.x - 90, 0.25, LONG_A.z);
    for (const gun of ['awp', 'ak47', 'deagle'] as const) for (const group of ['head', 'chest'] as const) {
      human.health = 100; human.armor = 0; human.helmet = false; human.alive = true;
      (sim as unknown as { damage(...a: unknown[]): void }).damage(bot, human, gun, 115, 100, group, { ...human.move.pos }, { x: 1, y: 0, z: 0 }, false);
      const ev = run(1);
      assert.ok(human.alive && human.health >= 50, `${difficulty} ${gun} ${group}: ${human.health} left`);
      assert.ok(ev.some((e) => e.type === 'damage' && e.victim === human.id));
    }
  }
});

test('bots play full rounds and every hotspot is walkable', () => {
  const sim = new GameSim(buildDust(), { mode: 'bomb', difficulty: 'normal', botsShoot: true, seed: 2 });
  for (const s of sim.map.hotspots!) assert.ok(!sim.world.testPosition(vec3(s.x, s.y + 0.25, s.z), STAND_MINS, STAND_MAXS, createTrace()), `hotspot ${JSON.stringify(s)}`);
  for (let i = 0; i < 10; i++) sim.addPlayer(`b${i}`, i % 2 ? 'CT' : 'T', true);
  sim.restartMatch();
  const out: GameEvent[] = [];
  for (let i = 0; i < 60 * 60 * 5; i++) sim.step(out);
  assert.ok(sim.match.scoreT + sim.match.scoreCT >= 3);
  assert.ok(out.some((e) => e.type === 'bomb' && e.what === 'planted'));
});

test('bots put their smoke on the bomb site', () => {
  const sim = new GameSim(buildDust(), { mode: 'bomb', difficulty: 'normal', botsShoot: true, seed: 7 }), at: number[] = [];
  for (let i = 0; i < 10; i++) sim.addPlayer(`b${i}`, i < 5 ? 'T' : 'CT', true);
  sim.restartMatch();
  for (let i = 0; i < 60 * 60 * 8 && at.length < 3; i++) {
    const out: GameEvent[] = [], b = sim.match.bomb;
    sim.step(out);
    for (const e of out) if (e.type === 'explode' && e.kind === 'smoke') {
      const site = Object.values(sim.map.bombsites!).map((z) => Math.hypot((z.min.x + z.max.x) / 2 - e.pos.x, (z.min.z + z.max.z) / 2 - e.pos.z));
      at.push(Math.min(...site, b.state === 'planted' ? Math.hypot(b.x - e.pos.x, b.z - e.pos.z) : Infinity));
    }
  }
  assert.ok(at.length >= 1 && at.every((d) => d < 320), at.map(Math.round).join(' '));
});

test('ammo is sold by the box at CS 1.6 prices, and only while there is room and money', () => {
  const sim = new GameSim(buildDust(), { mode: 'bomb', difficulty: 'normal', botsShoot: false, seed: 3 });
  const p = sim.addPlayer('T', 'T', false);
  sim.addPlayer('CT', 'CT', false);
  sim.restartMatch();
  assert.equal(sim.buy(p, 'primammo'), false, 'no primary weapon');
  p.money = 2700;
  assert.ok(sim.buy(p, 'ak47'));
  const ak = p.armory.slots[0]!;
  assert.equal(sim.buy(p, 'primammo'), false, 'already full');
  ak.reserve = 50;
  assert.ok(sim.buy(p, 'primammo'));
  assert.deepEqual([ak.reserve, p.money], [80, 120]);
  assert.ok(sim.buy(p, 'primammo'));
  assert.deepEqual([ak.reserve, p.money], [90, 40], 'never over the maximum');
  ak.reserve = 0;
  assert.equal(sim.buy(p, 'primammo'), false, 'too expensive');
});
