import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAPS, getMap } from '../src/map/index.ts';
import { GameSim } from '../src/game/sim.ts';

const start = (id: (typeof MAPS)[number]['id'], mode: 'bomb' | 'tdm') => {
  const s = new GameSim(getMap(id), { mode, difficulty: 'normal', botsShoot: false } as ConstructorParameters<typeof GameSim>[1]);
  for (let i = 0; i < 10; i++) s.addPlayer(`P${i}`, i % 2 ? 'T' : 'CT', false);
  return s;
};
const at = (p: { move: { pos: { x: number; z: number } } }) => ({ x: p.move.pos.x, z: p.move.pos.z });
const apart = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

for (const { id } of MAPS) {
  test(`${id}: a new round never starts from the point of the last one, and nobody shares a point`, () => {
    const s = start(id, 'bomb');
    s.startRound();
    for (let round = 0; round < 12; round++) {
      const before = s.players.map(at);
      s.startRound();
      s.players.forEach((p, i) => {
        assert.ok(apart(at(p), before[i]) > 48, 'another point');
        for (const o of s.players) if (o !== p) assert.ok(apart(at(p), at(o)) > 40, 'a point of its own');
      });
    }
  });

  for (const mode of ['tdm', 'bomb'] as const) test(`${id}: coming back after death ${mode === 'tdm' ? 'in deathmatch' : 'in the warm-up'} is away from the last start and the place of death`, () => {
    const s = start(id, mode), p = s.players[0];
    if (mode === 'bomb') { s.match.waiting = true; s.match.phase = 'live'; }
    s.spawn(p);
    for (let i = 0; i < 40; i++) {
      const from = at(p);
      p.alive = false;
      s.spawn(p);
      assert.ok(apart(at(p), from) > 300, `moved only ${apart(at(p), from)}`);
    }
  });
}
