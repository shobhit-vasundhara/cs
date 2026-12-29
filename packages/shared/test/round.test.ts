import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDust } from '../src/map/de-dust.ts';
import { GameSim } from '../src/game/sim.ts';

const map = buildDust();
const sim = () => new GameSim(map, { mode: 'bomb', difficulty: 'normal', botsShoot: false } as ConstructorParameters<typeof GameSim>[1]);

test('selling returns the price, once, and only for unused things of this round', () => {
  const s = sim(), p = s.addPlayer('A', 'CT', false);
  s.addPlayer('B', 'T', false);
  s.startRound();
  p.money = 5000;
  assert.ok(s.buy(p, 'mp5') && s.sell(p, 'mp5'));
  assert.equal(p.money, 5000);
  assert.equal(p.armory.slots[0], null);
  assert.equal(s.sell(p, 'mp5'), false);
  assert.ok(s.buy(p, 'deagle') && s.sell(p, 'deagle'));
  assert.equal(p.armory.slots[1]?.id, 'usp', 'the default pistol comes back');
  assert.ok(s.buy(p, 'flash') && s.buy(p, 'flash') && s.sell(p, 'flash'));
  assert.equal(p.armory.nades[1], 1);
  p.money = 5000;
  assert.ok(s.buy(p, 'vest') && s.buy(p, 'vesthelm'));
  assert.equal(p.money, 5000 - 1000, 'a helmet on top of a vest costs the difference');
  p.armor = 60;
  assert.equal(s.sell(p, 'vesthelm'), false, 'damaged armor cannot be sold');
  assert.ok(s.buy(p, 'm4a1'));
  p.armory.slots[0]!.clip--;
  assert.equal(s.sell(p, 'm4a1'), false, 'a fired gun cannot be sold');
});

test('spectators never spawn and do not hold up a round', () => {
  const s = sim(), a = s.addPlayer('A', 'CT', false), b = s.addPlayer('B', 'T', false), w = s.addPlayer('W', 'T', false, true);
  s.startRound();
  assert.deepEqual([a.alive, b.alive, w.alive], [true, true, false]);
  assert.notEqual(s.match.bomb.carrier, w.id);
});
